begin;

-- Remove the old branch once. Future allocation changes replace only private.record_collection.
do $migration$
declare
 dispatcher text := pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 authority text := pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 first_branch text := $q$ when 'collection_record_v1' then$q$;
 next_branch text := $q$ when 'entitlements_get_v1' then$q$;
 old_branch text;
 old_vars text := E' selected_debts uuid[]; debt_to_pay uuid; payment_order refcursor;\n';
 shared_ops text := $q$  'reservation_create_v1','reservation_capacity_override_v1',$q$;
begin
 old_branch := first_branch||split_part(split_part(dispatcher,first_branch,2),next_branch,1);
 if md5(old_branch) <> '35544bedf8d42987e637852f448f8f5d' or cardinality(string_to_array(dispatcher,first_branch))<>2
  or cardinality(string_to_array(dispatcher,old_vars))<>2 or cardinality(string_to_array(authority,shared_ops))<>2 then
  raise exception 'Collection dispatch or authority definition changed';
 end if;
 execute replace(replace(dispatcher,old_vars,''),old_branch,$q$ when 'collection_record_v1' then
  perform private.record_collection(r,org,center,record_id,operation_id,p_ids,idx);
  subject:='cash_movements';
$q$);
 execute replace(authority,shared_ops,$q$  'collection_record_v1',
$q$||shared_ops);
end$migration$;

commit;
