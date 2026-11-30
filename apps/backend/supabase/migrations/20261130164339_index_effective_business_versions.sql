begin;

create index policy_versions_scoped_effective on core.policy_versions
 (org_id,key,scope_center_id,effective_at desc,version desc,id desc);
create index product_versions_product_effective on core.product_versions
 (org_id,product_id,effective_at desc,created_at desc,id desc);
create index document_versions_document_effective on core.document_versions
 (org_id,document_id,effective_at desc,created_at desc,id desc);
create index saas_subscriptions_org_latest on core.saas_subscriptions
 (org_id,created_at desc,id desc);

-- Each scope contributes at most a single current version to the precedence rule.
create or replace function private.policy_at(org uuid,center uuid,k text,at_time timestamptz)
returns core.policy_versions language sql stable security invoker set search_path='' as $$
 select p.* from (
  (select v.* from core.policy_versions v
   where v.org_id=$1 and v.key=$3 and v.scope_center_id is null and v.effective_at<=$4
   order by v.effective_at desc,v.version desc,v.id desc limit 1)
  union all
  (select v.* from core.policy_versions v
   where v.org_id=$1 and v.key=$3 and v.scope_center_id=$2 and v.effective_at<=$4
   order by v.effective_at desc,v.version desc,v.id desc limit 1)
 ) p order by (p.scope_center_id is null and p.mandatory) desc,(p.scope_center_id is not null) desc limit 1
$$;

do $migration$
declare
 definition text:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 old_sql text:='select * into sub from core.saas_subscriptions where org_id=org order by created_at desc limit 1;';
begin
 if cardinality(string_to_array(definition,old_sql))<>2 then raise exception 'Subscription selector changed';end if;
 execute replace(definition,old_sql,replace(old_sql,'created_at desc','created_at desc,id desc'));
end
$migration$;
commit;
