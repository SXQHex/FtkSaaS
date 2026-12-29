CREATE OR REPLACE FUNCTION private.p06_import_row_apply(row_id uuid, operation uuid, ids uuid[], offset_i integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare x core.import_rows;prior private.p06_sources;person uuid;sale_id uuid;debt_id uuid;rel uuid;contact jsonb;refs jsonb:='[]';idx int:=offset_i;row_end int;deficit_count int;tz text;credits bigint;start_at timestamptz;end_at timestamptz;
begin
 select * into x from core.import_rows where id=row_id for update;
 if exists(select 1 from core.import_jobs where id=x.job_id and mapping->>'kind'='crm_applications') then return private.crm_import_row_apply(row_id,operation,ids,offset_i);end if;
 if x.id is null then perform private.fail('NOT_FOUND');end if;row_end:=offset_i+private.p06_opening_id_count(x.org_id,x.payload)-1;deficit_count:=(row_end-offset_i+1-12-coalesce(jsonb_array_length(x.payload->'contacts'),0))/3;
 perform private.p06_import_row_check(x.org_id,x.center_id,x.payload,x.source_namespace);
 select * into prior from private.p06_sources where org_id=x.org_id and source_namespace=x.source_namespace and source_key=x.source_key;
 if prior.org_id is not null then return prior.created_references;end if;
 person:=(x.payload->>'person_ref')::uuid;
 if person is null then
  person:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.people(id,org_id,display_name,state) values(person,x.org_id,x.payload->>'display_name','active');
  for contact in select value from jsonb_array_elements(coalesce(x.payload->'contacts','[]')) loop
   insert into core.person_contacts(id,org_id,person_id,kind,value) values(private.new_id(ids,idx),x.org_id,person,contact->>'kind',contact->>'value');idx:=idx+1;
  end loop;
 end if;
 refs:=jsonb_build_array(jsonb_build_object('type','people','id',person));
 if not exists(select 1 from private.person_center_relationships where org_id=x.org_id and center_id=x.center_id and person_id=person and kind='student' and state='active') then
  rel:=private.new_id(ids,idx);idx:=idx+1;insert into core.center_relationships(id,org_id,center_id,person_id,kind,state,started_at) values(rel,x.org_id,x.center_id,person,'student','active',clock_timestamp());refs:=refs||jsonb_build_array(jsonb_build_object('type','center_relationships','id',rel));
 end if;
 credits:=coalesce((x.payload->>'opening_credits')::bigint,0);
 if credits>0 then
  select timezone into tz from core.centers where org_id=x.org_id and id=x.center_id;
  start_at:=(x.payload->>'start_date')::date::timestamp at time zone tz;end_at:=(x.payload->>'end_date')::date::timestamp at time zone tz;
  if to_char(start_at at time zone tz,'YYYY-MM-DD HH24:MI')<>x.payload->>'start_date'||' 00:00' or to_char(end_at at time zone tz,'YYYY-MM-DD HH24:MI')<>x.payload->>'end_date'||' 00:00' then perform private.fail('VALIDATION_FAILED');end if;
  sale_id:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.sales(id,org_id,center_id,person_id,product_version_id,net_minor,currency,valid_from,valid_until,state,terms_hash,start_date,end_date,timezone,paid_days) values(sale_id,x.org_id,x.center_id,person,(x.payload->>'product_version_ref')::uuid,(x.payload->>'opening_credit_value_minor')::bigint,x.payload->>'currency',start_at,end_at,'active',encode(extensions.digest(x.payload::text,'sha256'),'hex'),(x.payload->>'start_date')::date,(x.payload->>'end_date')::date,tz,(x.payload->>'end_date')::date-(x.payload->>'start_date')::date);
  perform private.p05_assert_documents(x.org_id,x.center_id,person,jsonb_build_object('gate','sale','subject',jsonb_build_object('type','sales','id',sale_id)));
  insert into core.entitlement_accounts(id,org_id,sale_id,person_id,state,balance_version) values(private.new_id(ids,idx),x.org_id,sale_id,person,'active',1);idx:=idx+1;
  insert into core.entitlement_movements(id,org_id,sale_id,person_id,kind,quantity,operation_id) values(private.new_id(ids,idx),x.org_id,sale_id,person,'grant',credits,operation);idx:=idx+1;
  perform private.p06_settle_opening(x.org_id,sale_id,person,(x.payload->>'product_version_ref')::uuid,operation,ids,idx);
  -- The accepted reconciler starts its bank at300. Adapt its bank without
  -- altering its financial algorithm; reserve one extra ID per possible allocation.
  if deficit_count>0 then perform private.settlement_sync(x.org_id,null,sale_id,operation,array_fill(null::uuid,array[299])||ids[row_end-deficit_count:row_end-1]);end if;idx:=row_end;
  refs:=refs||jsonb_build_array(jsonb_build_object('type','sales','id',sale_id));
 end if;
 if coalesce((x.payload->>'opening_debt_minor')::bigint,0)>0 then
  debt_id:=private.new_id(ids,idx);idx:=idx+1;
  insert into core.debts(id,org_id,center_id,person_id,amount_minor,currency,due_at,state) values(debt_id,x.org_id,x.center_id,person,(x.payload->>'opening_debt_minor')::bigint,x.payload->>'currency',clock_timestamp(),'open');refs:=refs||jsonb_build_array(jsonb_build_object('type','debts','id',debt_id));
 end if;
 insert into private.p06_sources(org_id,source_namespace,source_key,center_id,payload_hash,person_id,created_references,operation_id) values(x.org_id,x.source_namespace,x.source_key,x.center_id,encode(extensions.digest(x.payload::text,'sha256'),'hex'),person,refs,operation);
 return refs;
end$function$;
