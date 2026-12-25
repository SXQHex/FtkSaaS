begin;

-- XREQ-096: a page opens with several light reads. One request runs them in one
-- RPC. Every read still goes through execute_operation, so it keeps its own
-- live session, role, plan and scope decision and its own result or error.
-- Listed operations take only sharing locks on the organization row; heavy
-- directories and operations finished by the Edge function stay separate.
create function private.is_page_read_operation(operation text) returns boolean
language sql immutable strict security invoker set search_path=''
return operation in (
 'account_get_v1','organizations_list_v1','centers_list_v1','roles_list_v1','subscription_get_v1',
 'settings_get_v1','settings_catalog_get_v1','policies_get_v1','disciplines_list_v1','people_list_v1',
 'person_get_v1','calendar_get_v1','session_get_v1','reservation_list_v1','attendance_get_v1',
 'products_list_v1','products_management_list_v1','finance_get_v1','management_state_get_v1','notifications_list_v1'
);

create function private.page_reads_get(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 -- The API role stops a statement at eight seconds and would lose every result.
 -- Reads not started within this budget return a retryable error instead.
 budget constant interval:=interval '4 seconds';
 started timestamptz:=clock_timestamp();
 reads jsonb:=p_request->'reads';total int;share int;item jsonb;bank uuid[];answer jsonb;results jsonb:='[]';code text;
begin
 total:=case when jsonb_typeof(reads)='array' then jsonb_array_length(reads) else 0 end;
 if total not between 1 and 20 or exists(
  select 1 from jsonb_array_elements(reads) x
  where not coalesce(private.is_page_read_operation(x->>'operation'),false) or jsonb_typeof(x->'request') is distinct from 'object'
   -- This selector simulates a booking under the exclusive organization lock.
   or (x->>'operation'='management_state_get_v1' and x#>>'{request,operation}'='waitlist_join_v1')
 ) then
  return jsonb_build_object('ok',false,'error',jsonb_build_object('code','VALIDATION_FAILED','retryable',false,'trace_id',private.new_id(p_ids,1)));
 end if;
 share:=(cardinality(p_ids)-1)/total;
 if share<32 then return jsonb_build_object('_internal_retry','uuid_bank_exhausted','required_uuid_count',32*total+1);end if;
 for i in 0..total-1 loop
  item:=reads->i;bank:=p_ids[i*share+2:(i+1)*share+1];
  if clock_timestamp()-started>=budget then
   answer:=jsonb_build_object('ok',false,'error',jsonb_build_object('code','TEMPORARY_FAILURE','retryable',true,'trace_id',bank[1]));
  else
   begin
    answer:=private.execute_operation(item->>'operation',item->'request',p_actor_auth_id,p_session_id,bank,p_aux);
   exception when others then
    code:=case when SQLSTATE='P0001' then SQLERRM else 'INTEGRITY_VIOLATION' end;
    answer:=jsonb_build_object('ok',false,'error',jsonb_build_object('code',code,'retryable',code in ('TEMPORARY_FAILURE','OPERATION_IN_PROGRESS'),'trace_id',bank[1]));
   end;
   if answer ? '_internal_retry' then return answer;end if;
  end if;
  results:=results||jsonb_build_array(jsonb_build_object('operation',item->'operation','result',answer));
 end loop;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('results',results),'trace_id',private.new_id(p_ids,1));
end$$;
revoke all on function private.is_page_read_operation(text),private.page_reads_get(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function private.is_page_read_operation(text),private.page_reads_get(jsonb,uuid,uuid,uuid[],jsonb) to service_role;

insert into private.runtime_operations(name,permission,billing_class,features) values('page_reads_get_v1','account.self','exempt',array[]::text[])
 on conflict(name) do update set permission=excluded.permission,billing_class=excluded.billing_class,features=excluded.features;
create function api_v1.page_reads_get_v1(p_request jsonb,p_actor_auth_id uuid,p_session_id uuid,p_ids uuid[],p_aux jsonb default null)
 returns jsonb language sql security invoker set search_path='' as $$select private.page_reads_get(p_request,p_actor_auth_id,p_session_id,p_ids,p_aux)$$;
revoke all on function api_v1.page_reads_get_v1(jsonb,uuid,uuid,uuid[],jsonb) from public,anon,authenticated;
grant execute on function api_v1.page_reads_get_v1(jsonb,uuid,uuid,uuid[],jsonb) to service_role;
notify pgrst,'reload schema';

commit;
