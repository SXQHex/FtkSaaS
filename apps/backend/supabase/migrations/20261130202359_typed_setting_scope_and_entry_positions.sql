begin;

-- scope_key is also the version and history identity. Derive its typed components
-- without rewriting that identity or including new columns in prepared archives.
create function private.settings_scope_uuid(part text) returns uuid
language sql immutable strict parallel safe set search_path='' as $$
 select case when part ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then part::uuid end
$$;

alter table private.frontend_settings
 add column scope_org_id uuid generated always as (
  case when scope in ('organization','center','member') and split_part(scope_key,':',1)=scope
       then private.settings_scope_uuid(split_part(scope_key,':',2)) end) stored,
 add column scope_center_id uuid generated always as (
  case when scope='center' and split_part(scope_key,':',1)='center'
       then private.settings_scope_uuid(split_part(scope_key,':',3)) end) stored,
 add column scope_account_id uuid generated always as (
  case when scope='user' then private.settings_scope_uuid(split_part(scope_key,':',2))
       when scope='member' then private.settings_scope_uuid(split_part(scope_key,':',3)) end) stored;
create index frontend_settings_org_scope on private.frontend_settings(scope_org_id,scope)
 where scope_org_id is not null;
create index frontend_settings_member_account on private.frontend_settings(scope_account_id)
 where scope='member' and scope_account_id is not null;

-- Only searchable keys and array offsets are derived. The published document
-- still owns the payload, its order, optimistic version and immutable history.
create table private.setting_entries (
 scope_key text not null references private.frontend_settings(scope_key) on update cascade on delete cascade,
 field text not null,
 entry_key text not null,
 entry_position integer not null check (entry_position>=0),
 primary key(scope_key,field,entry_key,entry_position)
);
create index setting_entries_public_form on private.setting_entries(entry_key,scope_key)
 where field='public_application_form';
alter table private.setting_entries enable row level security;
revoke all on private.setting_entries from public,anon,authenticated,service_role;
grant select on private.setting_entries to service_role;

create function private.settings_indexed_fields() returns text[]
language sql immutable parallel safe set search_path='' as $$
 select array['public_application_form','application_form_rules','agreement_templates','permission_templates',
  'report_templates','import_templates','availability_templates','package_templates','program_templates',
  'event_templates','collection_templates','crm_templates','automation_templates']
$$;

create function private.settings_entry_keys(field_name text, data jsonb)
returns table(entry_key text,entry_position integer)
language sql stable strict set search_path='' as $$
 select data->>'form_id',0
 where field_name='public_application_form' and data->>'form_id' is not null
 union all
 select k.key,(e.n-1)::integer from jsonb_array_elements(
  case when field_name<>'public_application_form' and jsonb_typeof(data)='array' then data else '[]' end
 ) with ordinality e(value,n)
 cross join lateral (select case when field_name<>'application_form_rules' then e.value->>'key'
  when pg_input_is_valid(e.value->>'form_id','uuid') then ((e.value->>'form_id')::uuid)::text end as key) k
 where k.key is not null
$$;

create function private.sync_setting_entries() returns trigger
language plpgsql security definer set search_path='' as $$
declare field_name text; previous jsonb;
begin
 if tg_op='UPDATE' then previous:=old.values; end if;
 if not (new.values ?| private.settings_indexed_fields() or coalesce(previous ?| private.settings_indexed_fields(),false)) then return null; end if;
 foreach field_name in array private.settings_indexed_fields() loop
  if previous->field_name is not distinct from new.values->field_name then continue; end if;
  with desired as materialized (
   select * from private.settings_entry_keys(field_name,new.values->field_name)
  ), removed as (
   delete from private.setting_entries e
   where e.scope_key=new.scope_key and e.field=field_name
    and not exists(select 1 from desired d where (d.entry_key,d.entry_position)=(e.entry_key,e.entry_position))
  )
  insert into private.setting_entries(scope_key,field,entry_key,entry_position)
  select new.scope_key,field_name,d.entry_key,d.entry_position from desired d
  where not exists(select 1 from private.setting_entries e where
   (e.scope_key,e.field,e.entry_key,e.entry_position)=(new.scope_key,field_name,d.entry_key,d.entry_position));
 end loop;
 return null;
end $$;

insert into private.setting_entries(scope_key,field,entry_key,entry_position)
select s.scope_key,v.key,e.entry_key,e.entry_position from private.frontend_settings s
cross join lateral jsonb_each(s.values) v
cross join lateral private.settings_entry_keys(v.key,v.value) e
where v.key=any(private.settings_indexed_fields());
create trigger sync_setting_entries after insert or update of values on private.frontend_settings
 for each row execute function private.sync_setting_entries();

create function private.settings_template_value(skey text,field_name text,lookup_key text,inherit boolean)
returns jsonb language sql stable set search_path='' as $$
 with source as (
  select i.org_id,coalesce('organization:'||i.org_id,skey) as scope_key
  from (select 1) anchor left join private.settings_template_inheritance i
   on inherit and i.scope_key=skey and i.field=field_name
 )
 select case when source.org_id is not null and (s.values->field_name) is null then
  (select x from jsonb_array_elements(private.frontend_settings_defaults('organization')->field_name) x
   where x->>'key'=lookup_key limit 1)
 else s.values->field_name->e.entry_position end
 from source left join private.frontend_settings s using(scope_key)
 left join lateral (select k.entry_position from private.setting_entries k
  where k.scope_key=source.scope_key and k.field=field_name and k.entry_key=lookup_key
  order by k.entry_position limit 1) e on true
$$;
revoke all on function private.settings_scope_uuid(text),private.settings_indexed_fields(),
 private.settings_entry_keys(text,jsonb),private.sync_setting_entries(),private.settings_template_value(text,text,text,boolean)
 from public,anon,authenticated;
grant execute on function private.settings_scope_uuid(text),private.settings_indexed_fields(),
 private.settings_entry_keys(text,jsonb),private.settings_template_value(text,text,text,boolean) to service_role;

CREATE OR REPLACE FUNCTION private.crm_form_rules(org uuid, form uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select coalesce((
 select s.values->'application_form_rules'->k.entry_position from private.setting_entries k
 join private.frontend_settings s using(scope_key)
 where k.scope_key='organization:'||org and k.field='application_form_rules' and k.entry_key=form::text
),'{"contact_requirement":"phone","required_fields":[]}'::jsonb)
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.agreement_preparation_resolve'::regproc);
 prior text;
begin
 prior:=$prior$select x into value from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->'agreement_templates','[]')) x where x->>'key'=r#>>'{source,key}';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected agreement_preparation_resolve definition';
 end if;
 source:=replace(source,prior,$updated$value:=private.settings_template_value(doc.scope_key,'agreement_templates',r#>>'{source,key}',true);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.permission_preparation_resolve'::regproc);
 prior text;
begin
 prior:=$prior$select x into value from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->'permission_templates','[]')) x where x->>'key'=r#>>'{source,key}';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected permission_preparation_resolve definition';
 end if;
 source:=replace(source,prior,$updated$value:=private.settings_template_value(doc.scope_key,'permission_templates',r#>>'{source,key}',true);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.pro_preparation_resolve'::regproc);
 prior text;
begin
 prior:=$prior$select x into value from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->(kind||'_templates'),'[]')) x where x->>'key'=r#>>'{source,key}';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected pro_preparation_resolve definition';
 end if;
 source:=replace(source,prior,$updated$value:=private.settings_template_value(doc.scope_key,(kind||'_templates'),r#>>'{source,key}',true);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.domain_preparation_resolve'::regproc);
 prior text;
begin
 prior:=$prior$select x into value from jsonb_array_elements(coalesce(doc.values->field,'[]')) x where x->>'key'=r#>>'{source,key}';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected domain_preparation_resolve definition';
 end if;
 source:=replace(source,prior,$updated$value:=private.settings_template_value(doc.scope_key,field,r#>>'{source,key}',false);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.work_template_resolve'::regproc);
 prior text;
begin
 prior:=$prior$select v into value from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->case r->>'kind' when 'report' then 'report_templates' when 'import' then 'import_templates' end,'[]')) v where v->>'key'=source->>'key';$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected work_template_resolve definition';
 end if;
 source:=replace(source,prior,$updated$value:=private.settings_template_value(doc.scope_key,case r->>'kind' when 'report' then 'report_templates' when 'import' then 'import_templates' end,source->>'key',true);$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.public_form_consent_evidence'::regproc);
 prior text;
begin
 prior:=$prior$select * into s from private.frontend_settings f where (f.scope_key='organization:'||p_org or f.scope_key like 'center:'||p_org||':%') and f.values#>>'{public_application_form,form_id}'=form::text$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected public_form_consent_evidence definition';
 end if;
 source:=replace(source,prior,$updated$select f.* into s from private.setting_entries e join private.frontend_settings f using(scope_key)
 where e.field='public_application_form' and e.entry_key=form::text and f.scope_org_id=p_org
 and (f.scope_key='organization:'||p_org or (f.scope='center' and f.scope_key like 'center:'||p_org||':%'))$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.public_form_binding_validate'::regproc);
 prior text;
begin
 prior:=$prior$select 1 from private.frontend_settings s where s.scope_key<>$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected public_form_binding_validate definition';
 end if;
 source:=replace(source,prior,$updated$select 1 from private.setting_entries e join private.frontend_settings s using(scope_key)
  where e.field='public_application_form' and e.entry_key=binding->>'form_id' and s.scope_key<>$updated$);
 prior:=$prior$and s.values#>>'{public_application_form,form_id}'=binding->>'form_id' and$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected public_form_binding_validate definition';
 end if;
 source:=replace(source,prior,$updated$and$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_pipeline_patch'::regproc);
 prior text;
begin
 prior:=$prior$f.scope='center' and f.scope_key like 'center:'||org||':%' and jsonb_array_length$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_patch definition';
 end if;
 source:=replace(source,prior,$updated$f.scope='center' and f.scope_org_id=org and jsonb_array_length$updated$);
 prior:=$prior$f.scope='center' and f.scope_key like 'center:'||org||':%' and exists($prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_patch definition';
 end if;
 source:=replace(source,prior,$updated$f.scope='center' and f.scope_org_id=org and exists($updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.account_profile_erasure'::regproc);
 prior text;
begin
 prior:=$prior$where scope_key='user:'||a.id or (scope='member' and split_part(scope_key,':',3)=a.id::text)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected account_profile_erasure definition';
 end if;
 source:=replace(source,prior,$updated$where scope_key='user:'||a.id or (scope='member' and scope_account_id=a.id)$updated$);
 prior:=$prior$where scope_key=skey or (scope='member' and split_part(scope_key,':',3)=a.id::text)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected account_profile_erasure definition';
 end if;
 source:=replace(source,prior,$updated$where scope_key=skey or (scope='member' and scope_account_id=a.id)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_directory_archive_source'::regproc);
 prior text;
begin
 prior:=$prior$  where (s.scope='organization' and s.scope_key='organization:'||target_org)
   or (s.scope='center' and exists(select 1 from core.centers c where c.org_id=target_org and s.scope_key='center:'||target_org||':'||c.id))
   or (s.scope='member' and s.scope_key~('^member:'||target_org||':[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'))$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_directory_archive_source definition';
 end if;
 source:=replace(source,prior,$updated$  where s.scope_org_id=target_org and (
   (s.scope='organization' and s.scope_key='organization:'||target_org)
   or (s.scope='center' and exists(select 1 from core.centers c where c.org_id=target_org
    and c.id=s.scope_center_id and s.scope_key='center:'||target_org||':'||c.id))
   or (s.scope='member' and s.scope_account_id is not null and s.scope_key='member:'||target_org||':'||s.scope_account_id))$updated$);
 prior:=$prior$'settings',s.scope_key,to_jsonb(s)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_directory_archive_source definition';
 end if;
 source:=replace(source,prior,$updated$'settings',s.scope_key,to_jsonb(s)-array['scope_org_id','scope_center_id','scope_account_id']$updated$);
 execute source;
end $migration$;

commit;
