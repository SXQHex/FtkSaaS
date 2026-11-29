begin;

-- These selectors share the CRM management reader, center resolver and access gate.
create function private.is_crm_management_operation(operation text) returns boolean
language sql immutable strict security invoker set search_path=''
return operation in (
 'lead_save_v1','crm_activity_save_v1','trial_offer_create_v1','trial_registration_confirm_v1',
 'lead_convert_v1','publication_set_v1','public_application_review_v1'
);

revoke all on function private.is_crm_management_operation(text) from public,anon,authenticated;
grant execute on function private.is_crm_management_operation(text) to service_role;

do $patch$
declare
 dispatcher text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 resolver text:=pg_get_functiondef('private.resolve_operation_center(text,jsonb,uuid,uuid,uuid)'::regprocedure);
 previous_list text:=$list$r->>'operation' in ('lead_save_v1','crm_activity_save_v1','trial_offer_create_v1','trial_registration_confirm_v1','lead_convert_v1','publication_set_v1','public_application_review_v1')$list$;
 previous_access text:='elsif perm_code=''management.inspect'' and '||previous_list||' then';
 previous_dispatch text:='else if p_operation=''management_state_get_v1'' and '||previous_list||' then';
 previous_resolver text:=$old$   and request->>'operation' in ('lead_save_v1','crm_activity_save_v1','trial_offer_create_v1',
    'trial_registration_confirm_v1','lead_convert_v1','publication_set_v1','public_application_review_v1') then$old$;
begin
 if cardinality(string_to_array(dispatcher,previous_access))<>2
   or cardinality(string_to_array(dispatcher,previous_dispatch))<>2
   or cardinality(string_to_array(resolver,previous_resolver))<>2 then
  raise exception 'CRM management selector anchor changed';
 end if;

 dispatcher:=replace(dispatcher,previous_access,
  $new$elsif perm_code='management.inspect' and private.is_crm_management_operation(r->>'operation') then$new$);
 dispatcher:=replace(dispatcher,previous_dispatch,
  $new$else if p_operation='management_state_get_v1' and private.is_crm_management_operation(r->>'operation') then$new$);
 resolver:=replace(resolver,previous_resolver,
  $new$   and private.is_crm_management_operation(request->>'operation') then$new$);

 execute dispatcher;
 execute resolver;
end$patch$;

commit;
