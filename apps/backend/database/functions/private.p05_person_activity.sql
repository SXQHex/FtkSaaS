CREATE OR REPLACE FUNCTION private.p05_person_activity(r jsonb, org uuid, center uuid, actor uuid, operation uuid, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare aid uuid:=private.new_id(ids,2);ver bigint:=1;
begin
 perform private.p05_person_activity_access(org,center,actor,r);
 if r->>'activity_id' is null then
  if r->>'expected_version' is not null then perform private.fail('VALIDATION_FAILED');end if;
  insert into core.crm_activities(id,org_id,center_id,person_id,kind,due_at,outcome,note,completed_at) values(aid,org,center,(r->>'person_id')::uuid,r->>'kind',(r->>'due_at')::timestamptz,r->>'outcome',r->>'note',case when r->>'kind' in ('contact','outcome') then clock_timestamp() end);
 else
  update core.crm_activities set kind=r->>'kind',due_at=(r->>'due_at')::timestamptz,outcome=r->>'outcome',note=r->>'note',completed_at=case when r->>'kind' in ('contact','outcome') then coalesce(completed_at,clock_timestamp()) end,version=version+1 where org_id=org and center_id=center and id=(r->>'activity_id')::uuid and person_id=(r->>'person_id')::uuid and lead_id is null and version=(r->>'expected_version')::bigint returning id,version into aid,ver;
  if not found then perform private.fail('VERSION_CONFLICT');end if;
 end if;
 return jsonb_build_object('primary_id',aid,'subject','crm_activities','version',ver,'data',jsonb_build_object('operation_id',operation,'primary_id',aid,'version',ver,'replayed',false,'related','[]'::jsonb));
end$function$;
