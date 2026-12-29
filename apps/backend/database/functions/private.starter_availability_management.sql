CREATE OR REPLACE FUNCTION private.starter_availability_management(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare scoped_resources jsonb; k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);
 cur jsonb;at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();token text;items jsonb;
 h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
begin
 if r->>'operation'<>'availability_save_v1' or r#>>'{selector,operation}' is distinct from r->>'operation'
  or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' or lim<1 or lim>200 then perform private.fail('VALIDATION_FAILED');end if;
 scoped_resources:=private.management_read_resources(org,center,r->>'operation',k);
 if r#>>'{page,cursor}' is not null then
  begin
   cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'UTF8')::jsonb;
   at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if cur->>'scope' is distinct from h or at is null or last_id is null or asof is null or not isfinite(at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with page as(
  select a.* from core.availability_rules a
  where a.org_id=org and a.center_id=center and exists (select 1 from jsonb_to_recordset(scoped_resources) x(kind text,id uuid) where x.kind=a.resource_kind and x.id=a.resource_id)
   and (k->>'rule_id' is null or a.id=(k->>'rule_id')::uuid) and a.created_at<=asof
   and (cur is null or (a.created_at,a.id)>(at,last_id))
  order by a.created_at,a.id limit lim+1
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'operation','availability_save_v1','entity',jsonb_build_object('type','availability_rules','id',id),'exists',true,'state',state,
  'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','availability_rules','id',id),'version',version)),
  'as_of',asof,'current',jsonb_build_object('operation','availability_save_v1','values',jsonb_build_object(
   'rule_id',id,'resource',jsonb_build_object('kind',resource_kind,'id',resource_id),'rule',jsonb_build_object('weekdays',weekdays,'local_start',local_start,'local_end',local_end,'valid_from',valid_from,'valid_until',valid_until)
  )),'_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then
  items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'UTF8'),'hex');
 end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality a(x,n);
 return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'primary_id',org,'subject','organizations');
end$function$;
