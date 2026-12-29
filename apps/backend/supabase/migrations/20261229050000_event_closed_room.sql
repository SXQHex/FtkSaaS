begin;
do $edit$
declare fn regprocedure:='private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure;src text:=pg_get_functiondef(fn);
 prior text:=$old$  if r->>'event_id' is null then
   if r ? 'expected_version' then perform private.fail('VERSION_CONFLICT');end if;
   insert into core.events($old$;
begin
 if array_length(string_to_array(src,prior),1)<>2 then raise exception 'Unexpected source in %',fn;end if;
 -- A closure binds the room of an event as it binds lessons. An event already in the room at that
 -- time stays editable. Weekly room hours remain a lesson rule.
 execute replace(src,prior,$new$  if r#>>'{venue,kind}'='internal' and exists(select 1 from core.availability_exceptions x where x.org_id=org and x.center_id=center
    and x.resource_kind='room' and x.resource_id=(r#>>'{venue,room_id}')::uuid and x.state='active'
    and x.starts_at<(r#>>'{interval,ends_at}')::timestamptz and x.ends_at>(r#>>'{interval,starts_at}')::timestamptz)
   and not exists(select 1 from core.events v where v.org_id=org and v.center_id=center and v.id=(r->>'event_id')::uuid
    and v.venue->>'kind'='internal' and (v.venue->>'room_id')::uuid=(r#>>'{venue,room_id}')::uuid
    and v.starts_at=(r#>>'{interval,starts_at}')::timestamptz and v.ends_at=(r#>>'{interval,ends_at}')::timestamptz)
  then perform private.fail('RESOURCE_CONFLICT');end if;
$new$||prior);
end$edit$;
commit;
