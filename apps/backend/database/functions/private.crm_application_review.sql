CREATE OR REPLACE FUNCTION private.crm_application_review(r jsonb, org uuid, c uuid, actor uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare app core.public_applications;target uuid;destination uuid;version_n bigint;entry jsonb;
begin
 perform private.crm_application_access(r,org,c,actor);
 select * into app from core.public_applications where org_id=org and id=(r->>'application_id')::uuid for update;
 if not found then perform private.fail('NOT_FOUND');end if;
 if app.version is distinct from (r->>'expected_version')::bigint then perform private.fail('VERSION_CONFLICT');end if;
 if app.state<>'pending' then perform private.fail('INVALID_STATE_TRANSITION');end if;
 if r->>'action'='assign_center' then
  if not private.is_org_reader(org,actor) then perform private.fail('FORBIDDEN');end if;
  destination:=(r->>'target_center_id')::uuid;
  if destination is null or r->>'person_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  perform private.assert_center(org,destination);
  update core.public_applications set center_id=destination,version=version+1,
   routing_history=routing_history||jsonb_build_array(jsonb_build_object('from_center_id',center_id,'to_center_id',destination,'actor_person_id',actor,'occurred_at',clock_timestamp()))
   where id=app.id returning version into version_n;
 elsif r->>'action'='close' then
  if r->>'person_id' is not null or r->>'target_center_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  update core.public_applications set state='closed',version=version+1 where id=app.id returning version into version_n;
 else
  if c is null then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'target_center_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
  if r->>'action'='match_existing' then
   target:=(r->>'person_id')::uuid;
   if target is null or not exists(select 1 from core.people where org_id=org and id=target and state='active') then perform private.fail('NOT_FOUND');end if;
   if not private.is_org_reader(org,actor) and not (exists(select 1 from core.center_relationships where org_id=org and center_id=c and person_id=target and state='active') or (exists(select 1 from private.person_origins where org_id=org and center_id=c and person_id=target) and not exists(select 1 from core.center_relationships where org_id=org and person_id=target))) then perform private.fail('NOT_FOUND');end if;
  elsif r->>'action'='create_candidate' then
   if r->>'person_id' is not null then perform private.fail('VALIDATION_FAILED');end if;
   target:=private.new_id(ids,24);
   insert into core.people(id,org_id,display_name,state) values(target,org,app.intake->>'display_name','active');
   if app.intake->>'phone' is not null then insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(ids,25),org,target,'phone',app.intake->>'phone');end if;
   if app.intake->>'email' is not null then insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(ids,23),org,target,'email',lower(btrim(app.intake->>'email')));end if;
  else perform private.fail('VALIDATION_FAILED');end if;
  if not exists(select 1 from core.center_relationships where org_id=org and center_id=c and person_id=target and kind in ('candidate','student') and state='active') then
   insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(private.new_id(ids,26),org,c,target,'candidate','active',clock_timestamp());
  end if;
  if not exists(select 1 from core.leads where org_id=org and center_id=c and person_id=target and state='open') then
   insert into core.leads(id,org_id,center_id,person_id,source,interest,state) values(private.new_id(ids,27),org,c,target,'public_application',coalesce(app.intake->>'interest',app.source_snapshot->>'form_key'),'open');
  end if;
  update core.public_applications set person_id=target,state='reviewed',version=version+1 where id=app.id returning version into version_n;
 end if;
 return jsonb_build_object('primary_id',app.id,'version',version_n,'subject','public_applications');
end$function$;
