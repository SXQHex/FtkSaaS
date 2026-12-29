CREATE OR REPLACE FUNCTION private.p07_merge_snapshot(org uuid, source uuid, target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ids uuid[]:=private.p07_person_members(org,source)||private.p07_person_members(org,target);ref record;rows_data jsonb;all_data jsonb:='[]';centers uuid[]:='{}';c uuid;entry jsonb;global_scope boolean:=false;table_name text;
begin
 select jsonb_build_array(jsonb_build_object('table','people','rows',jsonb_agg(to_jsonb(p) order by p.id))) into all_data from core.people p where p.org_id=org and p.id=any(ids);
 for ref in select distinct cl.relname tab,a.attname col from pg_constraint fk join pg_class cl on cl.oid=fk.conrelid join pg_namespace n on n.oid=cl.relnamespace join pg_attribute a on a.attrelid=cl.oid and a.attnum=any(fk.conkey) where fk.contype='f' and fk.confrelid='core.people'::regclass and n.nspname='core' and a.attname<>'org_id' and cl.relname not in ('audit_events','notifications','merge_requests','merge_approvals','previews') order by cl.relname,a.attname loop
  execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id),''[]''::jsonb) from core.%I x where x.org_id=$1 and x.%I=any($2)',ref.tab,ref.col) into rows_data using org,ids;
  all_data:=all_data||jsonb_build_array(jsonb_build_object('table',ref.tab,'column',ref.col,'rows',rows_data));
  if ref.tab<>'people' then
   for entry in select value from jsonb_array_elements(rows_data) loop
    c:=coalesce((entry->>'center_id')::uuid,(entry->>'scope_center_id')::uuid);
    if c is not null then centers:=array_append(centers,c);
    elsif ref.tab in ('role_assignments','organizations','instructor_agreements') then global_scope:=true;end if;
   end loop;
  end if;
 end loop;
 foreach table_name in array array['resource_bookings','availability_rules','availability_exceptions'] loop
  execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id),''[]''::jsonb) from core.%I x where x.org_id=$1 and x.resource_kind=''person'' and x.resource_id=any($2)',table_name) into rows_data using org,ids;
  all_data:=all_data||jsonb_build_array(jsonb_build_object('table',table_name,'rows',rows_data));
  for entry in select value from jsonb_array_elements(rows_data) loop centers:=array_append(centers,(entry->>'center_id')::uuid);end loop;
 end loop;
 select coalesce(jsonb_agg(to_jsonb(g) order by g.person_id,g.center_id),'[]') into rows_data from private.settlement_grants g where g.org_id=org and g.person_id=any(ids);
 all_data:=all_data||jsonb_build_array(jsonb_build_object('table','settlement_grants','rows',rows_data));
 for entry in select value from jsonb_array_elements(rows_data) loop c:=(entry->>'center_id')::uuid;if c is null then global_scope:=true;else centers:=array_append(centers,c);end if;end loop;
 if exists(select 1 from core.sales s join core.product_scopes p on p.org_id=s.org_id and p.product_version_id=s.product_version_id where s.org_id=org and s.person_id=any(ids) and p.scope_kind='organization_all') then global_scope:=true;end if;
 if global_scope then select array_agg(c.id order by c.id) into centers from core.centers c where c.org_id=org;end if;
 select coalesce(array_agg(distinct x order by x),'{}'::uuid[]) into centers from unnest(centers) x;
 all_data:=all_data||jsonb_build_array(jsonb_build_object('table','subscriber_numbers','rows',
  (select coalesce(jsonb_agg(to_jsonb(n) order by n.number),'[]'::jsonb) from private.subscriber_numbers n where n.org_id=org and n.person_id=any(ids))));
 return jsonb_build_object('hash',encode(extensions.digest(all_data::text,'sha256'),'hex'),'centers',to_jsonb(centers),'ids',to_jsonb(ids));
end$function$;
