-- XREQ-089 item 13: scope-wide run discovery, job rows filtered by run and the
-- display name of the person who started a manual run.
begin;

-- One run summary shared by automation detail recent_runs and discovery:runs.
create function private.automation_run_view(r private.automation_job_runs) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('run_id',r.id,'automation_id',r.automation_id,'automation_name',a.name,
  'initiator_kind',case when r.kind='manual' then 'manual' else 'automation' end,'initiator_person_id',r.initiator_person_id,
  -- The surviving profile's name, so a later merge still shows one person.
  'initiator_display_name',case when r.initiator_person_id is not null then (select p.display_name from core.people p where p.org_id=r.org_id and p.id=private.p07_person_root(r.org_id,r.initiator_person_id)) end,
  'center_id',r.center_id,'automation_version',r.automation_version,'created_at',r.created_at,'target_count',r.target_count,
  'state',case when s.in_progress>0 then 'in_progress' when s.succeeded=s.total then 'succeeded' when s.cancelled=s.total then 'cancelled' when s.succeeded>0 then 'partial' else 'failed' end,
  'job_count',s.total,'succeeded_count',s.succeeded,'failed_count',s.failed,'cancelled_count',s.cancelled,'in_progress_count',s.in_progress,'retry_available_count',s.retry,
  'email_accepted_count',s.accepted,'email_delivered_count',s.delivered)
 from core.automations a cross join lateral (
  select count(*) total,count(*) filter (where z.i->>'state'='succeeded') succeeded,count(*) filter (where z.i->>'state'='failed') failed,
   count(*) filter (where z.i->>'state'='cancelled') cancelled,count(*) filter (where z.i->>'state' in ('pending','running','retry_wait')) in_progress,
   count(*) filter (where (z.i->>'retry_available')::boolean) retry,count(*) filter (where z.i#>>'{email_job,state}'='succeeded') accepted,
   count(*) filter (where z.i#>>'{email_job,email_delivery,state}'='delivered') delivered
  from (select private.automation_job_item(c,j,a,x) i from private.p05_jobs c join core.outbox_jobs j on j.org_id=c.org_id and j.id=c.job_id
   join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
   where c.org_id=r.org_id and c.run_id=r.id) z) s
 where a.org_id=r.org_id and a.id=r.automation_id
$$;

-- Runs visible in one configuration scope: the run center must be accessible and
-- managed by the reader. Deleted automations keep their run history.
create function private.automation_insight_runs(org uuid,config_center uuid,actor uuid,automation uuid,lo timestamptz,hi timestamptz,stamp timestamptz)
returns table(id uuid,created_at timestamptz,state text,item jsonb) language sql stable security invoker set search_path='' as $$
 select r.id,r.created_at,q.v->>'state',q.v
 from private.automation_job_runs r join private.p05_configuration_scopes x on x.org_id=r.org_id and x.entity_id=r.automation_id
 cross join lateral (select private.automation_run_view(r) v) q
 where r.org_id=org and x.center_id is not distinct from config_center and (automation is null or r.automation_id=automation)
  and private.center_accessible(org,r.center_id) and private.is_manager(org,actor,r.center_id) and r.created_at<=stamp
  and (lo is null or r.created_at>=lo) and (hi is null or r.created_at<hi) and (q.v->>'job_count')::int>0
$$;

create index automation_job_runs_scope on private.automation_job_runs(org_id,created_at,id);

revoke all on function private.automation_run_view(private.automation_job_runs),private.automation_insight_runs(uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function private.automation_run_view(private.automation_job_runs),private.automation_insight_runs(uuid,uuid,uuid,uuid,timestamptz,timestamptz,timestamptz) to service_role;

CREATE OR REPLACE FUNCTION private.automation_run_summaries(org uuid, automation uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(q.v order by q.created_at desc,q.id desc),'[]') from (
  select r.id,r.created_at,private.automation_run_view(r) v from private.automation_job_runs r
  where r.org_id=$1 and r.automation_id=$2 and private.is_manager($1,$3,r.center_id) and exists(select 1 from private.p05_jobs c where c.org_id=r.org_id and c.run_id=r.id)
  order by r.created_at desc,r.id desc limit 10) q
$function$;

CREATE OR REPLACE FUNCTION private.automation_insight_directory(r jsonb, org uuid, center uuid, actor uuid, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';x private.p05_configuration_scopes;blocked text;preview jsonb;templates jsonb;plan jsonb;k jsonb:=r#>'{selector,key}';view_name text:=k->>'discovery';c uuid;execution_center uuid:=(k->>'execution_center_id')::uuid;
 seg core.segments;selected core.automations;lim int:=coalesce((r#>>'{page,limit}')::int,50);sorting text;h text;cur jsonb;last_at timestamptz;last_id uuid;
 stamp timestamptz:=statement_timestamp();items jsonb;token text;summary jsonb;lo timestamptz:=(k#>>'{interval,starts_at}')::timestamptz;hi timestamptz:=(k#>>'{interval,ends_at}')::timestamptz;
begin
 if op not in ('segment_save_v1','automation_save_v1') or r#>>'{selector,operation}' is distinct from op or lim<1 or lim>200
  or (r->'entity' is not null and r->'entity'<>'null'::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
 perform private.p05_access(op,r||k,org,center,actor,account);
 c:=case when k#>>'{scope,kind}'='center' then (k#>>'{scope,center_id}')::uuid else null end;
 if op='segment_save_v1' then
  if view_name is null or view_name not in ('matches','automations','preview') then perform private.fail('VALIDATION_FAILED');end if;
  if view_name='preview' then
   -- Unsaved definition: validated like a save, evaluated live, never stored.
   if k?'segment_id' or execution_center is null then perform private.fail('VALIDATION_FAILED');end if;
   perform private.segment_definition_validate(k->'definition');
   if (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  else
  select s.* into seg from core.segments s join private.p05_configuration_scopes x on x.org_id=s.org_id and x.entity_id=s.id
   where s.org_id=org and s.id=(k->>'segment_id')::uuid and x.center_id is not distinct from c;
  if seg.id is null then perform private.fail('NOT_FOUND');end if;
  if view_name='matches' then
   if seg.state<>'active' or execution_center is null or (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  end if;
  end if;
 else
  if view_name is null or view_name not in ('jobs','runs','run_preview','templates') or (view_name='run_preview' and (k->>'automation_id' is null or execution_center is null)) then perform private.fail('VALIDATION_FAILED');end if;
  if k->>'automation_id' is not null then
   select a.* into selected from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
    where a.org_id=org and a.id=(k->>'automation_id')::uuid and x.center_id is not distinct from c;
   if selected.id is null or (view_name='run_preview' and private.automation_is_deleted(selected.id)) then perform private.fail('NOT_FOUND');end if;
  end if;
  if view_name='run_preview' then
   select * into x from private.p05_configuration_scopes where org_id=org and entity_id=selected.id;
   if (c is not null and c<>execution_center) or not private.center_accessible(org,execution_center) then perform private.fail('NOT_FOUND');end if;
   if not private.is_manager(org,actor,execution_center) then perform private.fail('FORBIDDEN');end if;
  end if;
  if view_name='runs' and coalesce(k->>'state','all') not in ('all','in_progress','succeeded','partial','failed','cancelled') then perform private.fail('VALIDATION_FAILED');end if;
  -- Job rows of one run: the run must be visible in this scope (and automation, when given).
  if k->>'run_id' is not null and not exists(select 1 from private.automation_job_runs r join private.p05_configuration_scopes x on x.org_id=r.org_id and x.entity_id=r.automation_id
   where r.org_id=org and r.id=(k->>'run_id')::uuid and x.center_id is not distinct from c and (selected.id is null or r.automation_id=selected.id)
    and private.center_accessible(org,r.center_id) and private.is_manager(org,actor,r.center_id)) then perform private.fail('NOT_FOUND');end if;
  if k?'interval' and (lo is null or hi is null or not isfinite(lo) or not isfinite(hi) or lo>=hi) then perform private.fail('VALIDATION_FAILED');end if;
 end if;
 sorting:=coalesce(r#>>'{page,sort}',case when view_name in ('jobs','runs') then 'created_at_desc' else 'created_at_asc' end);
 if sorting not in ('created_at_asc','created_at_desc') then perform private.fail('VALIDATION_FAILED');end if;
 h:=encode(extensions.digest(jsonb_build_object('actor',actor,'account',account,'request',r-'request_id'-'page','sort',sorting,'segment_version',seg.version)::text,'sha256'),'hex');
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;stamp:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(stamp) or stamp>statement_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 if view_name in ('matches','preview') then
  with audience as materialized(select * from private.segment_definition_people(org,execution_center,actor,case when view_name='preview' then k->'definition' else seg.definition end)),page as (
   select * from audience p where p.matches and (last_id is null or sorting='created_at_asc' and (p.created_at,p.id)>(last_at,last_id) or sorting='created_at_desc' and (p.created_at,p.id)<(last_at,last_id))
    order by case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,
     case when sorting='created_at_asc' then p.id end,case when sorting='created_at_desc' then p.id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','segment_save_v1','entity',jsonb_build_object('type','people','id',p.id),'exists',true,'state','active',
   'versions','[]'::jsonb,'as_of',stamp,'current',null,'segment_match',jsonb_build_object('person_id',p.id,'display_name',p.display_name),'_at',p.created_at) order by
   case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,case when sorting='created_at_asc' then p.id end,case when sorting='created_at_desc' then p.id end desc) from page p),'[]'),
   jsonb_build_object('audience_count',(select count(*) from audience),'matched_count',(select count(*) from audience where matches),
    'using_automations',(select count(*) from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id where a.org_id=org and a.segment_id=seg.id and not private.automation_is_deleted(a.id) and ((x.center_id is null and private.is_org_reader(org,actor)) or (x.center_id is not null and private.center_accessible(org,x.center_id) and private.is_manager(org,actor,x.center_id))))) into items,summary;
 elsif view_name='automations' then
  select coalesce(jsonb_agg(q.item order by case when sorting='created_at_asc' then q.created_at end,case when sorting='created_at_desc' then q.created_at end desc,case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc),'[]') into items from (
   select a.id,a.created_at,jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','automations','id',a.id),'exists',true,'state',a.state,
    'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','automations','id',a.id),'version',a.version)),'as_of',stamp,'current',null,
    'automation_reference',jsonb_build_object('id',a.id,'version',a.version,'name',a.name,'enabled',x.enabled),'_at',a.created_at) item
   from core.automations a join private.p05_configuration_scopes x on x.org_id=a.org_id and x.entity_id=a.id
   where a.org_id=org and a.segment_id=seg.id and not private.automation_is_deleted(a.id) and ((x.center_id is null and private.is_org_reader(org,actor)) or (x.center_id is not null and private.center_accessible(org,x.center_id) and private.is_manager(org,actor,x.center_id)))
    and (last_id is null or sorting='created_at_asc' and (a.created_at,a.id)>(last_at,last_id) or sorting='created_at_desc' and (a.created_at,a.id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then a.created_at end,case when sorting='created_at_desc' then a.created_at end desc,
    case when sorting='created_at_asc' then a.id end,case when sorting='created_at_desc' then a.id end desc limit lim+1
  ) q;
 elsif view_name='templates' then
  items:='[]';
  select coalesce(jsonb_agg(q.item order by q.code),'[]') into templates from (
   select distinct on (t.code) t.code,jsonb_build_object('template_key',t.code,'scope',case when t.scope_key='platform' then 'platform' else 'organization' end,'title',t.content->>'title','language',t.language,'version',t.version) item
   from private.content_templates t cross join lateral (select private.automation_email_template(org,t.code,private.content_languages(org,null,'notification')) picked) p
   where t.channel='email' and t.code~'^automation\.[a-z0-9_.-]{1,100}$' and t.scope_key in ('platform','organization:'||org) and t.id=(p.picked).id
   order by t.code limit 100) q;
 elsif view_name='run_preview' then
  blocked:=private.automation_run_blocked(org,selected,x,execution_center);
  plan:='[]';
  if blocked is null then
   begin plan:=coalesce((select jsonb_agg(to_jsonb(p)) from private.automation_run_plan(org,selected,execution_center) p),'[]');
   exception when sqlstate 'P0001' then if sqlerrm not in ('POLICY_NOT_CONFIGURED','FORBIDDEN') then raise;end if;blocked:='policy_not_configured';end;
  end if;
  if blocked is null and (select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null)>200 then blocked:='too_many_targets';end if;
  if blocked is null and not exists(select 1 from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null) then blocked:='no_eligible_targets';end if;
  with page as (
   select * from jsonb_to_recordset(plan) as p(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where (last_id is null or sorting='created_at_asc' and (p.created_at,p.person_id)>(last_at,last_id) or sorting='created_at_desc' and (p.created_at,p.person_id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,
    case when sorting='created_at_asc' then p.person_id end,case when sorting='created_at_desc' then p.person_id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','people','id',p.person_id),'exists',true,'state',null,
   'versions','[]'::jsonb,'as_of',stamp,'current',null,'automation_run_target',jsonb_build_object('person_id',p.person_id,'display_name',p.display_name,'outcome',case when p.skip_reason is null then 'eligible' else 'skipped' end,'skip_reason',p.skip_reason),'_at',p.created_at) order by
   case when sorting='created_at_asc' then p.created_at end,case when sorting='created_at_desc' then p.created_at end desc,case when sorting='created_at_asc' then p.person_id end,case when sorting='created_at_desc' then p.person_id end desc) from page p),'[]') into items;
  preview:=jsonb_build_object('automation_id',selected.id,'automation_version',selected.version,'execution_center_id',execution_center,'action_kind',selected.action->>'kind','action_channel',selected.action->>'channel',
   'target_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text)),'eligible_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is null),'skipped_count',(select count(*) from jsonb_to_recordset(plan) as pr(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where skip_reason is not null),
   'blocked_reason',blocked,'preview_fingerprint',case when blocked is null then private.automation_run_fingerprint(selected,execution_center,(select coalesce(jsonb_agg(jsonb_build_array(p.person_id,p.target_id) order by p.person_id,p.target_id),'[]') from jsonb_to_recordset(plan) as p(person_id uuid,target_id uuid,created_at timestamptz,display_name text,skip_reason text) where p.skip_reason is null)) end);
 elsif view_name='runs' then
  with scoped as materialized(select * from private.automation_insight_runs(org,c,actor,selected.id,lo,hi,stamp)),page as (
   select * from scoped q where (coalesce(k->>'state','all')='all' or q.state=k->>'state')
    and (last_id is null or sorting='created_at_asc' and (q.created_at,q.id)>(last_at,last_id) or sorting='created_at_desc' and (q.created_at,q.id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then q.created_at end,case when sorting='created_at_desc' then q.created_at end desc,
    case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','automation_runs','id',q.id),'exists',true,'state',q.state,
   'versions','[]'::jsonb,'as_of',stamp,'current',null,'automation_run',q.item,'_at',q.created_at) order by
   case when sorting='created_at_asc' then q.created_at end,case when sorting='created_at_desc' then q.created_at end desc,case when sorting='created_at_asc' then q.id end,case when sorting='created_at_desc' then q.id end desc) from page q),'[]') into items;
 else
  with scoped as materialized(select * from private.automation_insight_jobs(org,c,actor,selected.id,lo,hi,stamp) j where k->>'run_id' is null or j.item->>'run_id'=k->>'run_id'),page as (
   select * from scoped j where (coalesce(k->>'state','all')='all' or j.state=k->>'state')
    and (last_id is null or sorting='created_at_asc' and (j.created_at,j.id)>(last_at,last_id) or sorting='created_at_desc' and (j.created_at,j.id)<(last_at,last_id))
   order by case when sorting='created_at_asc' then j.created_at end,case when sorting='created_at_desc' then j.created_at end desc,
    case when sorting='created_at_asc' then j.id end,case when sorting='created_at_desc' then j.id end desc limit lim+1
  ) select coalesce((select jsonb_agg(jsonb_build_object('operation','automation_save_v1','entity',jsonb_build_object('type','outbox_jobs','id',j.id),'exists',true,'state',j.state,
   'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','outbox_jobs','id',j.id),'version',j.item->'version')),'as_of',stamp,'current',null,'automation_job',j.item,'_at',j.created_at) order by
   case when sorting='created_at_asc' then j.created_at end,case when sorting='created_at_desc' then j.created_at end desc,case when sorting='created_at_asc' then j.id end,case when sorting='created_at_desc' then j.id end desc) from page j),'[]'),
   jsonb_build_object('total',(select count(*) from scoped),'pending',(select count(*) from scoped where state='pending'),'running',(select count(*) from scoped where state='running'),
    'retry_wait',(select count(*) from scoped where state='retry_wait'),'succeeded',(select count(*) from scoped where state='succeeded'),'failed',(select count(*) from scoped where state='failed'),
    'cancelled',(select count(*) from scoped where state='cancelled'),'notifications_created',(select count(distinct result_ref->>'id') from scoped where result_ref->>'type'='notifications'),
    'followups_created',(select count(distinct result_ref->>'id') from scoped where result_ref->>'type'='crm_activities'),'retry_available',(select count(*) from scoped where (item->>'retry_available')::bool),'email_delivery','not_supported') into items,summary;
 end if;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',items->-1#>'{entity,id}','as_of',stamp)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]') into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('items',items,'next_cursor',token,'as_of',stamp)||case when view_name in ('matches','preview') then jsonb_build_object('segment_summary',summary) when view_name='jobs' then jsonb_build_object('automation_queue_summary',summary) when view_name='run_preview' then jsonb_build_object('automation_run_preview',preview) when view_name='templates' then jsonb_build_object('automation_templates',templates) else '{}'::jsonb end;
end$function$;

commit;
