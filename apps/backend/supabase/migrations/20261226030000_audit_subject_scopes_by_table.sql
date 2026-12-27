begin;

-- The audit list counts every readable row of the organization, and asked for the center of each
-- subject with its own dynamic query. Ask once per table for all of its subjects instead. The rule
-- for one subject and the rule for a table share one owner, so the readable rows do not change.
create function private.audit_subject_table(p_table text,out gate text,out centered boolean)
language plpgsql immutable security invoker set search_path='' as $$
begin
 gate:=case when p_table in ('import_jobs','import_rows') then 'import.execute'
  when p_table in ('event_payment_preparations','sales','debts','debt_adjustments','cash_movements','student_credit_movements','earnings','instructor_payments','instructor_agreements') then 'finance.read'
  when p_table in ('organizations','account_links','invitations','permission_overrides','settlement_requests','instructor_offers','merge_approvals','report_jobs','automations','segments','content_templates','product_drafts') then 'manager' end;
 centered:=p_table in ('rooms','sessions','reservations','attendance_entries','attendance_closures','sales','debts','debt_adjustments','cash_movements','student_credit_movements','earnings','leads','crm_activities',
  'import_jobs','import_rows','products','product_versions','classes','class_assignments','program_versions','events','event_registrations','event_assignments','event_payment_preparations','lesson_requests',
  'center_relationships','center_disciplines','person_disciplines','negative_limit_overrides','permission_overrides','instructor_agreements','instructor_payments','availability_rules','availability_exceptions',
  'waitlist_entries','seat_offers','trial_offers','publications','public_applications','merge_approvals','session_assignments');
end$$;

create function private.audit_subject_scopes(p_org uuid,p_center uuid,p_table text,p_ids uuid[]) returns table(subject_id uuid,relation text,gate text)
language plpgsql stable security invoker set search_path='' as $$
declare table_gate text;centered boolean;
begin
 select x.gate,x.centered into table_gate,centered from private.audit_subject_table(p_table) x;
 if centered then
  -- A subject of another center gives no row, exactly as audit_subject_scope does.
  return query execute format('select k.id,case when x.id is null then ''missing'' when x.center_id is null then ''organization'' else ''center'' end,
   case when x.center_id is null then ''manager'' else $4 end
   from unnest($2) k(id) left join core.%I x on x.org_id=$1 and x.id=k.id where x.center_id is null or x.center_id=$3',p_table)
   using p_org,p_ids,p_center,table_gate;
 else
  return query select k.id,s.relation,s.gate from unnest(p_ids) k(id) cross join lateral private.audit_subject_scope(p_org,p_center,p_table,k.id) s;
 end if;
end$$;

do $migration$
declare
 definition text := pg_get_functiondef('private.audit_subject_scope(uuid,uuid,text,uuid)'::regprocedure);
 gate_from int := strpos(definition,' gate:=case when p_table in (''import_jobs''');
 gate_to int := strpos(definition,' case'||chr(10)||' when p_table=''centers''');
 list_from int := strpos(definition,' when p_table in (''rooms'',''sessions''');
 list_to int := strpos(definition,'  execute format(''select x.center_id from core.%I x');
 anchor text;
 replacement text;
begin
 if gate_from=0 or gate_to<gate_from or list_from<gate_to or list_to<list_from
  or cardinality(string_to_array(definition,'declare c uuid;')) <> 2 then raise exception 'Unexpected audit subject scope'; end if;
 definition := left(definition,gate_from-1)
  ||' select x.gate,x.centered into gate,centered from private.audit_subject_table(p_table) x;'||chr(10)
  ||substr(definition,gate_to,list_from-gate_to)||' when centered then'||chr(10)||substr(definition,list_to);
 execute replace(definition,'declare c uuid;','declare centered boolean;c uuid;');

 -- The operation list was parsed again for every operation name; its text does not change.
 definition := pg_get_functiondef('private.audit_operation_visibility(text)'::regprocedure);
 foreach anchor in array array[' LANGUAGE sql','AS $function$'||chr(10)||' select case'||chr(10),chr(10)||' end'||chr(10)||'$function$'] loop
  if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected audit operation visibility'; end if;
  definition := replace(definition,anchor,case when anchor like '%LANGUAGE%' then ' LANGUAGE plpgsql'
   when anchor like '%select case%' then 'AS $function$'||chr(10)||'begin'||chr(10)||' return case'||chr(10)
   else chr(10)||' end;'||chr(10)||'end'||chr(10)||'$function$' end);
 end loop;
 execute definition;

 definition := pg_get_functiondef('private.audit_visible_events(uuid,uuid,uuid,uuid[],boolean)'::regprocedure);
 foreach anchor in array array[
  'select s.t,s.i,x.relation,',
  'from (select distinct e.t,e.i from events e where e.t<>''accounts'') s cross join lateral private.audit_subject_scope(p_org,p_center,s.t,s.i) x'] loop
  if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected visible audit events'; end if;
  replacement := case when anchor like 'select%' then 'select s.t,x.subject_id i,x.relation,'
   else 'from (select e.t,array_agg(distinct e.i) ids from events e where e.t<>''accounts'' group by e.t) s cross join lateral private.audit_subject_scopes(p_org,p_center,s.t,s.ids) x' end;
  definition := replace(definition,anchor,replacement);
 end loop;
 execute definition;
end$migration$;

-- These three run once per row or per shown value. As SQL functions, or with joins that cannot match,
-- they were prepared again on every call; the results are the same.
create or replace function private.audit_shown_value(p_org uuid,v jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' set plan_cache_mode=auto as $$
begin
 case jsonb_typeof(v)
 when 'string' then return to_jsonb(left(v#>>'{}',200));
 when 'number' then return case when v#>>'{}' ~ '^-?[0-9]+$' then v else to_jsonb(v#>>'{}') end;
 when 'boolean' then return v;
 when 'array' then return to_jsonb(left((select string_agg(x#>>'{}',', ' order by n) from jsonb_array_elements(v) with ordinality z(x,n) where jsonb_typeof(x) in ('string','number','boolean')),200));
 when 'object' then
  if v?'people' then return (select to_jsonb(left(string_agg(p.display_name,', ' order by p.display_name),200)) from (select distinct private.p07_person_root(p_org,(x#>>'{}')::uuid) id from jsonb_array_elements(v->'people') x) i
   join core.people p on p.org_id=p_org and p.id=i.id);end if;
  -- A merged person keeps its own row; its name is the one that was merged away.
  if v?'merged' then return (select to_jsonb(left(p.display_name,200)) from core.people p where p.org_id=p_org and p.id=(v->>'merged')::uuid);end if;
  return null;
 else return null;
 end case;
end$$;

create or replace function private.audit_named_subject(p_action text,p_table text,p_id uuid,p_diff jsonb) returns table(subject_table text,subject_id uuid)
language plpgsql immutable security invoker set search_path='' as $$
declare named uuid;named_table text;
begin
 if p_table='product_drafts' then named_table:='products';named:=coalesce(p_diff->>'product_id',p_diff#>>'{before,product_id}')::uuid;
 elsif p_action like 'settlement\_request\_%' then named_table:='settlement_requests';named:=(p_diff->>'settlement_request_id')::uuid;
 elsif p_action like 'instructor\_offer\_%' then named_table:='instructor_offers';named:=(p_diff->>'offer_id')::uuid;end if;
 subject_table:=case when named is null then p_table else named_table end;subject_id:=coalesce(named,p_id);
 return next;
end$$;

create or replace function private.audit_command_reason(p_org uuid,r jsonb) returns text
language plpgsql stable security invoker set search_path='' as $$
declare direct text:=private.audit_request_reason(r);preview uuid;
begin
 if direct is not null then return direct;end if;
 preview:=coalesce(r#>>'{preview,id}',r#>>'{impact_approval,id}',r#>>'{impact_approval,preview,id}')::uuid;
 if preview is null then return null;end if;
 return (select coalesce(private.audit_request_reason(x.payload),private.audit_request_reason(x.payload->'request'),private.audit_request_reason(c.request),private.audit_request_reason(l.payload))
  from (select preview id) p
  left join (core.previews v join private.preview_payloads x on x.preview_id=v.id) on v.id=p.id and v.org_id=p_org
  left join private.p06_previews c on c.preview_id=p.id and c.org_id=p_org left join private.p07_lifecycle_previews l on l.id=p.id and l.org_id=p_org);
end$$;

revoke all on function private.audit_subject_table(text),private.audit_subject_scopes(uuid,uuid,text,uuid[]) from public,anon,authenticated;
grant execute on function private.audit_subject_table(text),private.audit_subject_scopes(uuid,uuid,text,uuid[]) to service_role;

commit;
