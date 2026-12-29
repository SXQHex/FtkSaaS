CREATE OR REPLACE FUNCTION private.p06_import_row_check(org uuid, center uuid, payload jsonb, namespace text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare p core.people;pv core.product_versions;c jsonb;credits bigint:=coalesce((payload->>'opening_credits')::bigint,0);debt bigint:=coalesce((payload->>'opening_debt_minor')::bigint,0);n bigint;prior private.p06_sources;
begin
 if private.current_plan_name(org)='starter' then
  if private.starter_scope_required(org) then perform private.fail('PLAN_LIMIT_REACHED');end if;
  perform private.starter_assert_selected(org,'student',(payload->>'person_ref')::uuid);
  if coalesce((payload->>'opening_credits')::bigint,0)>0 and not private.starter_product_allowed(org,(payload->>'product_version_ref')::uuid) then perform private.fail('PLAN_FEATURE_UNAVAILABLE');end if;
 end if;
 if payload->>'source_key' is null or payload->>'display_name' is null or length(btrim(payload->>'source_key')) not between 1 and 500 or length(btrim(payload->>'display_name')) not between 1 and 500 then perform private.fail('VALIDATION_FAILED');end if;
 select * into prior from private.p06_sources where org_id=org and source_namespace=namespace and source_key=payload->>'source_key';
 if prior.org_id is not null then if prior.import_kind<>'students' then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
  if prior.center_id<>center or prior.payload_hash<>encode(extensions.digest(payload::text,'sha256'),'hex') then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;return;
 end if;
 if payload->>'person_ref' is not null then
  select * into p from core.people where org_id=org and id=(payload->>'person_ref')::uuid and state='active';
  if p.id is null or not exists(select 1 from private.person_center_relationships where org_id=org and person_id=p.id and center_id=center) then perform private.fail('NOT_FOUND');end if;
 end if;
 for c in select value from jsonb_array_elements(coalesce(payload->'contacts','[]')) loop
  if c->>'kind' not in ('email','phone') or length(c->>'value') not between 1 and 320 then perform private.fail('VALIDATION_FAILED');end if;
 end loop;
 if credits<0 or debt<0 or (credits>0 or debt>0) and (payload->>'currency' is null or payload->>'currency' !~ '^[A-Z]{3}$') then perform private.fail('VALIDATION_FAILED');end if;
 if debt>0 then perform private.require_feature(org,'F19');end if;
 if credits>0 then
  perform private.require_feature(org,'F15');perform private.require_feature(org,'F19');
  select * into pv from core.product_versions where org_id=org and id=(payload->>'product_version_ref')::uuid and effective_at<=clock_timestamp();
  if pv.id is null or pv.kind<>'credits' or pv.currency is distinct from payload->>'currency' or credits>pv.credits then perform private.fail('VALIDATION_FAILED');end if;
  if pv.center_id<>center and not exists(select 1 from core.product_scopes where org_id=org and product_version_id=pv.id and scope_kind='organization_all') then perform private.fail('FORBIDDEN');end if;
  -- Explicit full-package historical basis, never current catalog price or a
  -- fabricated payment. Remaining credits may be lower than original quantity.
  if payload->>'opening_credit_value_minor' is null or (payload->>'opening_credit_value_minor')::bigint<0 or payload->>'start_date' is null or payload->>'end_date' is null or (payload->>'end_date')::date<=(payload->>'start_date')::date then perform private.fail('VALIDATION_FAILED');end if;
  -- Opening balances do not reconstruct historical consumption or cent slots.
  -- Never overquote a historical-used-price refund or guess a remaining slice.
  if pv.refund_method not in ('none','credit_ratio') or credits<pv.credits and mod((payload->>'opening_credit_value_minor')::bigint,pv.credits)<>0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 end if;
 perform private.require_feature(org,'F07');
 if not exists(select 1 from private.person_center_relationships where org_id=org and person_id=p.id and kind='student' and state='active') then
  n:=private.plan_limit(org,'active_students');if n is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  if private.starter_student_count(org)>=n then perform private.fail('PLAN_LIMIT_REACHED');end if;
 end if;
end$function$;
