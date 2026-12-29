CREATE OR REPLACE FUNCTION private.p04_management(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare op text:=r->>'operation';k jsonb:=r#>'{selector,key}';lim int:=coalesce((r#>>'{page,limit}')::int,50);cur jsonb;last_at timestamptz;last_id uuid;asof timestamptz:=clock_timestamp();items jsonb;token text;feature text;
 h text:=md5(jsonb_build_object('actor',actor,'request',r-'request_id'-'page')::text);
begin
 if op='crm_activity_save_v1' and k->>'person_id' is not null then return jsonb_build_object('data',private.p05_activity_page(r,org,center,actor,true),'primary_id',center,'subject','centers');end if;
 if op='public_application_review_v1' then return private.crm_application_page(r,org,center,actor);end if;
 if r#>>'{selector,key,directory}' is not null then
  return jsonb_build_object('data',private.crm_discovery_page(r,org,center,actor),'primary_id',center,'subject','centers');
 end if;
 if r#>>'{selector,operation}' is distinct from op or lim<1 or lim>200 or coalesce(r#>>'{page,sort}','created_at_asc')<>'created_at_asc' then perform private.fail('VALIDATION_FAILED');end if;
 perform private.p04_read_access(op,r||k,org,center,actor);
 for feature in select unnest(features) from private.runtime_operations where name=op loop perform private.require_feature(org,feature);end loop;
 if r#>>'{page,cursor}' is not null then
  begin cur:=convert_from(decode(r#>>'{page,cursor}','hex'),'utf8')::jsonb;
   if cur->>'scope' is distinct from h or cur->>'at' is null or cur->>'id' is null or cur->>'as_of' is null then perform private.fail('VALIDATION_FAILED');end if;
   last_at:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;asof:=(cur->>'as_of')::timestamptz;
   if not isfinite(last_at) or not isfinite(asof) or asof>clock_timestamp() then perform private.fail('VALIDATION_FAILED');end if;
  exception when others then perform private.fail('VALIDATION_FAILED');end;
 end if;
 with rows as(
  select l.id,l.created_at,l.version,l.state,'leads'::text subject,jsonb_build_object('lead_id',l.id,'person_id',l.person_id,'source',l.source,'interest',l.interest,'assigned_to',l.assigned_person_id,'pipeline',case when l.pipeline is null then null else jsonb_build_object('stage_key',l.pipeline_stage_key,'tag_keys',coalesce((select jsonb_agg(t->'key') from jsonb_array_elements(l.pipeline->'tags') t),'[]'),'loss_reason',l.pipeline->'loss_reason') end) vals
  from core.leads l where op='lead_save_v1' and l.org_id=org and l.center_id=center and l.person_id=(k->>'person_id')::uuid and (k->>'lead_id' is null or l.id=(k->>'lead_id')::uuid) and private.p04_can_read_lead(org,center,actor)
  union all select l.id,l.created_at,l.version,l.state,'leads',jsonb_build_object('lead_id',l.id) from core.leads l where op='lead_convert_v1' and l.org_id=org and l.center_id=center and l.id=(k->>'lead_id')::uuid
  union all select a.id,a.created_at,a.version,case when a.completed_at is null then 'open' else 'completed' end,'crm_activities',jsonb_build_object('activity_id',a.id,'lead_id',a.lead_id,'kind',a.kind,'due_at',a.due_at,'outcome',a.outcome,'note',a.note)
  from core.crm_activities a where op='crm_activity_save_v1' and a.org_id=org and a.center_id=center and a.lead_id=(k->>'lead_id')::uuid and (k->>'activity_id' is null or a.id=(k->>'activity_id')::uuid)
  union all select p.id,p.created_at,p.version,case when p.published then 'published' else 'draft' end,'publications',jsonb_build_object('session_id',p.session_id,'event_id',p.event_id,'published',p.published,'public_details',p.public_details)
  from core.publications p where op='publication_set_v1' and p.org_id=org and p.center_id=center and ((k->>'session_id' is not null and p.session_id=(k->>'session_id')::uuid) or (k->>'event_id' is not null and p.event_id=(k->>'event_id')::uuid))
  union all select a.id,a.created_at,a.version,a.state,'public_applications',jsonb_build_object('application_id',a.id,'person_id',a.person_id,'contact',a.target_contact,'publication_id',a.publication_id)
  from core.public_applications a where op='public_application_review_v1' and a.org_id=org and a.center_id=center and (k->>'application_id' is null or a.id=(k->>'application_id')::uuid)
  union all select o.id,o.created_at,o.version,case when o.state='active' and o.expires_at<=clock_timestamp() then 'expired' else o.state end,'trial_offers',
  case when op='trial_registration_confirm_v1' then jsonb_build_object('offer_id',o.id) else jsonb_build_object('lead_id',o.lead_id,'product_version_id',o.product_version_id,'session_id',o.session_id,'offer_id',o.id,'expires_at',o.expires_at) end
  from core.trial_offers o where op in ('trial_offer_create_v1','trial_registration_confirm_v1') and o.org_id=org and o.center_id=center
  and ((op='trial_registration_confirm_v1' and o.id=(k->>'offer_id')::uuid) or (op='trial_offer_create_v1' and o.lead_id=(k->>'lead_id')::uuid and o.product_version_id=(k->>'product_version_id')::uuid and (k->>'session_id' is null or o.session_id=(k->>'session_id')::uuid)))
 ),page as(select * from rows where created_at<=asof and (cur is null or (created_at,id)>(last_at,last_id)) order by created_at,id limit lim+1)
 select coalesce(jsonb_agg(jsonb_build_object('operation',op,'entity',jsonb_build_object('type',subject,'id',id),'exists',true,'state',state,
 'versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type',subject,'id',id),'version',version)),
 'as_of',asof,'current',jsonb_build_object('operation',op,'values',vals),'_at',created_at) order by created_at,id),'[]'::jsonb) into items from page;
 if jsonb_array_length(items)>lim then items:=items-lim;token:=encode(convert_to(jsonb_build_object('scope',h,'at',items->-1->'_at','id',(items->-1)#>'{entity,id}','as_of',asof)::text,'utf8'),'hex');end if;
 select coalesce(jsonb_agg(x-'_at' order by n),'[]'::jsonb) into items from jsonb_array_elements(items) with ordinality z(x,n);
 return jsonb_build_object('data',jsonb_build_object('items',items,'next_cursor',token,'as_of',asof),'primary_id',center,'subject','centers');
end$function$;
