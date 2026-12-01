begin;

-- Readers still fence organization suspension and permission changes until commit.
do $migration$
declare
 definition text := pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 anchor text := $sql$'centers_list_v1','people_list_v1','roles_list_v1','subscription_get_v1',$sql$;
begin
 if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected organization read lock selection'; end if;
 execute replace(definition,anchor,anchor||E'\n  ''session_get_v1'',''reservation_list_v1'',''policies_get_v1'',');
end$migration$;

commit;
