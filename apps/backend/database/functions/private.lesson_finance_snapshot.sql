CREATE OR REPLACE FUNCTION private.lesson_finance_snapshot(org uuid, session uuid, declaration jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ss core.sessions;d jsonb;ag core.instructor_agreements;result jsonb:='[]';participants jsonb;session_display jsonb;
begin
 select * into ss from core.sessions where org_id=org and id=session;
 select jsonb_build_object('title',coalesce(c.name,d.name),'scheduled_duration_seconds',extract(epoch from ss.ends_at-ss.starts_at))
 into session_display from core.disciplines d
 left join core.classes c on c.org_id=d.org_id and c.center_id=ss.center_id and c.id=ss.class_id
 where d.org_id=org and d.id=ss.discipline_id;
 if not (declaration ? 'performed') or not (declaration ? 'performed_instructor_ids') then perform private.fail('VALIDATION_FAILED');end if;
 if (declaration->>'performed')::bool and jsonb_array_length(declaration->'performed_instructor_ids')=0 then perform private.fail('VALIDATION_FAILED');end if;
 if not (declaration->>'performed')::bool and jsonb_array_length(declaration->'performed_instructor_ids')>0 then perform private.fail('VALIDATION_FAILED');end if;
 if exists(select 1 from jsonb_array_elements_text(declaration->'performed_instructor_ids') x group by x having count(*)>1) then perform private.fail('VALIDATION_FAILED');end if;

 select coalesce(jsonb_agg(jsonb_build_object('reservation_id',v.id,'sale_id',case when v.source_sale_id is null and df.id is not null then null else a.sale_id end,'product_id',case when v.source_sale_id is null and df.id is not null then null else p.product_id end,'kind',coalesce(p.kind,'credits'),
 'trial',v.trial_offer_id is not null and coalesce((select (o.terms_snapshot->>'price_minor')::bigint=0 from core.trial_offers o where o.org_id=v.org_id and o.id=v.trial_offer_id),true),'quantity',coalesce(a.quantity,df.quantity,1),'unit_minor',case when v.source_sale_id is null and df.id is not null then v.negative_basis_minor::numeric else case when p.kind='credits' then sl.net_minor::numeric/nullif(p.credits,0) else null end end::text,
 'currency',case when v.source_sale_id is null and df.id is not null then v.negative_basis_currency else sl.currency end,'negative',v.source_sale_id is null and df.id is not null)),'[]'::jsonb) into participants
 from core.reservations v
 left join lateral(select x.* from core.entitlement_allocations x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) a on true
 left join lateral(select x.* from core.credit_deficits x where x.org_id=org and x.reservation_id=v.id order by x.created_at desc,x.id desc limit 1) df on true
 left join core.sales sl on sl.org_id=org and sl.id=a.sale_id left join core.product_versions p on p.org_id=org and p.id=sl.product_version_id
 where v.org_id=org and v.session_id=session and v.state in('active','completed');
 for d in select x from jsonb_array_elements(private.legacy_schedule_defaults(org,ss.class_id,
  coalesce((select jsonb_agg(jsonb_build_object('person_id',a.person_id,'duty',a.duty,'agreement_id',a.agreement_id)) from core.session_assignments a where a.org_id=org and a.session_id=session and a.state='active'),'[]'),ss.assignment_mode='legacy')) x where x->>'duty'='instructor' loop
  select a.* into ag from core.instructor_agreements a
   join core.session_assignments q on q.org_id=a.org_id and q.center_id=a.center_id and q.agreement_id=a.id
   join private.instructor_offers z on z.org_id=q.org_id and z.center_id=q.center_id and z.id=q.offer_id
   where a.org_id=org and a.center_id=ss.center_id and q.session_id=session and q.person_id=(d->>'person_id')::uuid
    and q.state='active' and q.duty='instructor' and z.state='accepted' and z.agreement_id=a.id and z.person_id=q.person_id
    and z.sessions @> jsonb_build_array(jsonb_build_object('session_id',session));
  if ag.id is null or ag.person_id<>(d->>'person_id')::uuid or ag.discipline_id<>ss.discipline_id or ag.format<>ss.format or ag.valid_from>ss.starts_at or (ag.valid_until is not null and ag.valid_until<=ss.starts_at) then
   if not (declaration->>'performed')::bool then continue;end if;
   perform private.fail('POLICY_NOT_CONFIGURED');end if;
  perform private.pay_terms_validate(org,ag.terms);
  result:=result||jsonb_build_array(jsonb_build_object('person_id',ag.person_id,'agreement_id',ag.id,'terms',ag.terms,'participants',participants,'session_display',session_display,'format',ss.format,'performed',(declaration->>'performed')::bool and (declaration->'performed_instructor_ids') ? ag.person_id::text));
 end loop;
 if jsonb_array_length(result)=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 if exists(select 1 from jsonb_array_elements_text(declaration->'performed_instructor_ids') x where not exists(select 1 from jsonb_array_elements(result) y where y->>'person_id'=x)) then perform private.fail('VALIDATION_FAILED');end if;
 if (declaration->>'performed')::bool and jsonb_array_length(result)=0 then perform private.fail('POLICY_NOT_CONFIGURED');end if;
 return result;
end$function$;
