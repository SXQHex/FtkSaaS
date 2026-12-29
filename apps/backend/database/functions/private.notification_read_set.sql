CREATE OR REPLACE FUNCTION private.notification_read_set(r jsonb, org uuid, actor uuid, operation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 members uuid[];
 affected bigint;
 stamp timestamptz:=statement_timestamp();
begin
 if not (r?'all_unread') then return private.notification_selection_read_set(r,org,actor,operation);end if;

 perform private.notification_read_scope(r,org,actor);
 members:=private.p07_person_members(org,actor);
 -- Match the explicit batch's lock order when either command touches the same row.
 with selected as materialized (
  select n.id from core.notifications n where n.org_id=org and n.recipient_person_id=any(members)
   and n.inbox_visibility='inbox' and n.read_at is null and n.created_at<=stamp
  order by n.id for update
 )
 update core.notifications n set read_at=stamp,version=n.version+1
 from selected where n.org_id=org and n.id=selected.id;
 get diagnostics affected=row_count;

 return jsonb_build_object('data',jsonb_build_object('operation_id',operation,'primary_id',actor,
  'related','[]'::jsonb,'replayed',false),'primary_id',actor,'subject','people',
  'audit',jsonb_build_object('all_unread',true,'updated_count',affected));
end$function$;
