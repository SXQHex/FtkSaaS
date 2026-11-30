begin;

create extension if not exists pg_trgm with schema extensions;

-- Display names share a single case-folded index between literal people search
-- and the existing CRM LIKE pattern. Source and interest remain separate fields.
create index people_name_substring on core.people using gin(lower(display_name) extensions.gin_trgm_ops);
create index leads_text_substring on core.leads using gin(source extensions.gin_trgm_ops,interest extensions.gin_trgm_ops);

-- The review paths compare complete normalized contacts. They never match on a
-- phone or email fragment, including for a person who can read the contact.
create index crm_contact_phone_match on core.person_contacts(org_id,private.crm_contact_phone(value),person_id)
 where kind='phone';
create index crm_contact_email_match on core.person_contacts(org_id,lower(btrim(value)),person_id)
 where kind='email';

create function private.people_substring_pattern(term text) returns text
language sql immutable strict parallel safe set search_path='' as $$
 select '%'||replace(replace(replace(lower(term),chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_')||'%'
$$;
revoke all on function private.people_substring_pattern(text) from public,anon,authenticated;
grant execute on function private.people_substring_pattern(text) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.execute_operation'::regproc);
 prior text;
begin
 prior:=$prior$  else
  with candidates as materialized (
   select p.id,p.created_at from core.people p where p.org_id=org and p.state='active'
    and (org_reader or p.id=person or (people_operational_reader and private.person_operational_scope_matches(org,center,p.id,cm)) or private.person_assigned_access(org,person,center,p.id))
    and (r->>'query' is null or strpos(lower(p.display_name),lower(r->>'query'))>0 or exists(
  select 1 from private.subscriber_numbers sn where sn.org_id=org and sn.person_id=p.id and sn.number::text=btrim(r->>'query')))
$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected execute_operation definition';
 end if;
 source:=replace(source,prior,$updated$  else
  with candidates as materialized (
   select p.id,p.created_at from core.people p where p.org_id=org and p.state='active'
    and (org_reader or p.id=person or (people_operational_reader and private.person_operational_scope_matches(org,center,p.id,cm)) or private.person_assigned_access(org,person,center,p.id))
    and (r->>'query' is null or p.id in (
     select hit.id from core.people hit where hit.org_id=org and hit.state='active'
      and lower(hit.display_name) like private.people_substring_pattern(r->>'query')
     union all
     select sn.person_id from private.subscriber_numbers sn where sn.org_id=org
      and sn.number=(case when pg_input_is_valid(btrim(r->>'query'),'bigint') then btrim(r->>'query') end)::bigint
      and sn.number::text=btrim(r->>'query')
    ))
$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_visible_leads'::regproc);
 prior text;
begin
 prior:=$prior$(r->>'query' is null or p.display_name ilike '%'||(r->>'query')||'%' or l.source ilike '%'||(r->>'query')||'%' or l.interest ilike '%'||(r->>'query')||'%')$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_visible_leads definition';
 end if;
 source:=replace(source,prior,$updated$(r->>'query' is null or l.id in (
  select hit.id from core.leads hit where hit.org_id=p_org and (p_center is null or hit.center_id=p_center)
   and (hit.source ilike '%'||(r->>'query')||'%' or hit.interest ilike '%'||(r->>'query')||'%')
  union all
  select hit.id from core.people named join core.leads hit on hit.org_id=named.org_id and hit.person_id=named.id
  where named.org_id=p_org and (p_center is null or hit.center_id=p_center)
   and lower(named.display_name) like lower('%'||(r->>'query')||'%')
 ))$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p04_leads_page'::regproc);
 prior text;
begin
 prior:=$prior$ where l.org_id=org and (center is null or l.center_id=center) and l.created_at<=asof and private.center_accessible(org,l.center_id)
 and coalesce(private.p04_can_lead(org,l.center_id,actor,l.assigned_person_id),false)
 and (r->>'query' is null or p.display_name ilike '%'||(r->>'query')||'%' or l.source ilike '%'||(r->>'query')||'%' or l.interest ilike '%'||(r->>'query')||'%')
 and$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p04_leads_page definition';
 end if;
 source:=replace(source,prior,$updated$ where$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.account_person_directory'::regproc);
 prior text;
begin
 prior:=$prior$where p.org_id=org and p.merged_into_id is null
 ), rows as$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected account_person_directory definition';
 end if;
 source:=replace(source,prior,$updated$where p.org_id=org and p.merged_into_id is null
   and (k->>'query' is null or lower(p.display_name) like private.people_substring_pattern(k->>'query'))
 ), rows as$updated$);
 prior:=$prior$where p.display_name is not null and (k->>'query' is null or strpos(lower(p.display_name),lower(k->>'query'))>0)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected account_person_directory definition';
 end if;
 source:=replace(source,prior,$updated$where p.display_name is not null$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.class_student_directory'::regproc);
 prior text;
begin
 prior:=$prior$p.id=v.root group by$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected class_student_directory definition';
 end if;
 source:=replace(source,prior,$updated$p.id=v.root
  where k->>'query' is null or lower(p.display_name) like private.people_substring_pattern(k->>'query')
  group by$updated$);
 prior:=$prior$where p.display_name is not null and (k->>'query' is null or strpos(lower(p.display_name),lower(k->>'query'))>0)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected class_student_directory definition';
 end if;
 source:=replace(source,prior,$updated$where p.display_name is not null$updated$);
 execute source;
end $migration$;

commit;
