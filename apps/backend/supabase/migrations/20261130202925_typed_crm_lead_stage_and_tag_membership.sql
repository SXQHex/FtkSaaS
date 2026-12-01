begin;

-- Activities reference their lead. Keep one current stage per lead and retain
-- the original label and tag order in its snapshot and immutable audit events.
alter table core.leads add column pipeline_stage_key text
 generated always as (pipeline#>>'{stage,key}') stored;
create index leads_pipeline_stage on core.leads(org_id,pipeline_stage_key,center_id,created_at,id)
 where pipeline_stage_key is not null;

create table private.lead_tags (
 lead_id uuid not null references core.leads(id) on update cascade on delete cascade,
 tag_key text not null,
 primary key(lead_id,tag_key)
);
create index lead_tags_by_key on private.lead_tags(tag_key,lead_id);
alter table private.lead_tags enable row level security;
revoke all on private.lead_tags from public,anon,authenticated,service_role;
grant select on private.lead_tags to service_role;

create function private.crm_lead_tag_keys(tags jsonb) returns setof text
language sql immutable strict parallel safe set search_path='' as $$
 select distinct entry->>'key' from jsonb_array_elements(
  case when jsonb_typeof(tags)='array' then tags else '[]' end
 ) entry where entry->>'key' is not null
$$;
insert into private.lead_tags(lead_id,tag_key)
select l.id,t.tag_key from core.leads l
cross join lateral private.crm_lead_tag_keys(l.pipeline->'tags') t(tag_key)
where l.pipeline is not null;

create function private.sync_lead_tags() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.pipeline->'tags' is not distinct from new.pipeline->'tags' then return null; end if;
 if tg_op='INSERT' and coalesce(new.pipeline->'tags','[]')='[]'::jsonb then return null; end if;
 with desired as materialized (select k tag_key from private.crm_lead_tag_keys(new.pipeline->'tags') k),
 removed as (
  delete from private.lead_tags t where t.lead_id=new.id and not exists(
   select 1 from desired d where d.tag_key=t.tag_key)
 )
 insert into private.lead_tags(lead_id,tag_key)
 select new.id,d.tag_key from desired d where not exists(
  select 1 from private.lead_tags t where t.lead_id=new.id and t.tag_key=d.tag_key);
 return null;
end $$;
create trigger sync_lead_tags after insert or update of pipeline on core.leads
 for each row execute function private.sync_lead_tags();
revoke all on function private.crm_lead_tag_keys(jsonb),private.sync_lead_tags() from public,anon,authenticated;
grant execute on function private.crm_lead_tag_keys(jsonb) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_visible_leads'::regproc);
 prior text;
begin
 prior:=$prior$private.crm_pipeline_view(l)#>>'{stage,key}'$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_visible_leads definition';
 end if;
 source:=replace(source,prior,$updated$l.pipeline_stage_key$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_pipeline_summary'::regproc);
 prior text;
begin
 prior:=$prior$pipeline#>>'{stage,key}' stage_key$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_summary definition';
 end if;
 source:=replace(source,prior,$updated$pipeline_stage_key stage_key$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p04_management'::regproc);
 prior text;
begin
 prior:=$prior$'stage_key',l.pipeline#>>'{stage,key}'$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p04_management definition';
 end if;
 source:=replace(source,prior,$updated$'stage_key',l.pipeline_stage_key$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.crm_pipeline_patch'::regproc);
 prior text;
begin
 prior:=$prior$l.pipeline#>>'{stage,key}'$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_patch definition';
 end if;
 source:=replace(source,prior,$updated$l.pipeline_stage_key$updated$);
 prior:=$prior$or exists(select 1 from jsonb_array_elements(l.pipeline->'tags') t where
     not exists(select 1 from jsonb_array_elements(config->'tags') x where x->>'key'=t->>'key') and
     not ((config->>'allow_center_tags')::boolean and exists(select 1 from private.frontend_settings f,jsonb_array_elements(coalesce(f.values->'crm_local_tags','[]')) x where f.scope_key='center:'||org||':'||l.center_id and x->>'key'=t->>'key')))))$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_patch definition';
 end if;
 source:=replace(source,prior,$updated$or exists(select 1 from private.lead_tags t where t.lead_id=l.id and
     not exists(select 1 from jsonb_array_elements(config->'tags') x where x->>'key'=t.tag_key) and
     not ((config->>'allow_center_tags')::boolean and exists(select 1 from private.frontend_settings f,jsonb_array_elements(coalesce(f.values->'crm_local_tags','[]')) x where f.scope_key='center:'||org||':'||l.center_id and x->>'key'=t.tag_key)))))$updated$);
 prior:=$prior$from core.leads l,jsonb_array_elements(l.pipeline->'tags') t where l.org_id=org and l.center_id=center and l.state='open'
   and not exists(select 1 from jsonb_array_elements(config->'tags'||tags) x where x->>'key'=t->>'key'))$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected crm_pipeline_patch definition';
 end if;
 source:=replace(source,prior,$updated$from core.leads l join private.lead_tags t on t.lead_id=l.id where l.org_id=org and l.center_id=center and l.state='open'
   and not exists(select 1 from jsonb_array_elements(config->'tags'||tags) x where x->>'key'=t.tag_key))$updated$);
 execute source;
end $migration$;

commit;
