CREATE OR REPLACE FUNCTION private.frontend_settings_read(op text, r jsonb, account uuid, person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare
 org uuid:=(r->>'org_id')::uuid;
 skey text:=private.frontend_settings_key(r,account,person);
 descriptor jsonb;
 history_cursor jsonb;
 history_at timestamptz;
 history_id uuid;
 history_asof timestamptz:=clock_timestamp();
 history_items jsonb;
 next_token text;
 more boolean;
begin
 if op='settings_get_v1' then return private.frontend_settings_view(r,account,person);end if;
 if op='settings_catalog_get_v1' then
  select coalesce(jsonb_agg(jsonb_build_object(
   'key',f->>'key','group',f->>'group','consumer',f->>'consumer',
   'writable',
    (f->>'key'<>'sharing_restrictions' or coalesce((select (values->>'allow_center_sharing_restrictions')::boolean
     from private.frontend_settings where scope_key='organization:'||org),false))
    and (f->>'key'<>'application_form_rules' or private.pro_preparation_licensed(org,'crm'))
    and (f->>'key' not in ('crm_pipeline','crm_local_tags') or coalesce(private.current_plan_name(org),'') in ('pro','business'))
    and (f->>'key'<>'crm_local_tags' or coalesce((private.crm_pipeline_catalog(org)->>'allow_center_tags')::boolean,false))
    and (f->>'key' not in ('program_templates','event_templates','collection_templates','crm_templates','automation_templates')
     or private.pro_preparation_licensed(org,split_part(f->>'key','_',1)))
    and (f->>'key'<>'permission_templates' or private.permission_preparation_licensed(org))
    and (f->>'key'<>'agreement_templates' or private.agreement_preparation_licensed(org))
    and private.reminder_field_writable(r->>'scope',f->>'key',org)
    and (f#>>'{schema,type}' is distinct from 'null')
    and (not (r->>'scope'='organization' and f->>'key' like 'billing_%')
     or exists(select 1 from core.organizations where id=org and owner_person_id=person))
  ) order by f->>'key'),'[]') into descriptor
  from jsonb_array_elements(private.frontend_settings_fields()) f where f->>'scope'=r->>'scope';

  return jsonb_build_object(
   'scope',r->>'scope','catalog_version',26,'fields',descriptor,
   'defaults',private.frontend_settings_defaults(r->>'scope'),
   'work_templates',private.work_templates_available(org,account,person,coalesce((r->>'template_center_id')::uuid,(r->>'center_id')::uuid)),
   'preparation_templates',private.domain_preparations_available(org,(r->>'center_id')::uuid,person)
    ||private.pro_preparations_available(org,(r->>'center_id')::uuid,person),
   'notification_delivery',private.notification_delivery_support(org),'brand_packages','[]'::jsonb,
   'limitations',jsonb_build_array(
    'Only the returned closed fields are writable. Domain commands retain their existing APIs.',
    'Only system color/font packages are approved. Logo images use logo_image and authenticated media_get_v1. External providers remain unavailable.',
    'Consent is separate from stored advertising or analytics preferences.'
   )
  ) || case when coalesce((r->>'include_configured_forms')::boolean,false)
   then jsonb_build_object('configured_forms',private.configured_forms_page(r,org,person)) else '{}'::jsonb end;
 end if;

 if op='settings_history_get_v1' then
  if r->>'cursor' is not null then
   begin
    history_cursor:=convert_from(decode(r->>'cursor','hex'),'UTF8')::jsonb;
    history_at:=(history_cursor->>'at')::timestamptz;
    history_id:=(history_cursor->>'id')::uuid;
    history_asof:=(history_cursor->>'as_of')::timestamptz;
    if history_cursor->>'scope' is distinct from md5(skey) or history_at is null or history_id is null
     or history_asof is null or not isfinite(history_at) or not isfinite(history_asof)
     or history_at>history_asof or history_asof>clock_timestamp() then
     perform private.fail('VALIDATION_FAILED');
    end if;
   exception when others then perform private.fail('VALIDATION_FAILED');
   end;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
   'id',h.id,'actor_account_id',h.actor_account_id,'at',h.at,
   'before',h.before_values,'after',h.after_values,'reason',h.reason,
   'media_change',private.settings_media_change(h.operation_id)
  ) || case when h.sharing_consents<>'[]'
   then jsonb_build_object('sharing_consents',private.sharing_content_expand(h.sharing_consents)) else '{}'::jsonb end
   order by h.at desc,h.id desc),'[]') into history_items
  from (select * from private.frontend_settings_history
   where lower(scope_key)=skey and at<=history_asof and (history_at is null or (at,id)<(history_at,history_id))
   order by at desc,id desc limit 51) h;

  more:=jsonb_array_length(history_items)>50;
  if more then
   history_items:=history_items-50;
   next_token:=encode(convert_to(jsonb_build_object(
    'scope',md5(skey),'at',history_items#>>'{49,at}','id',history_items#>>'{49,id}','as_of',history_asof
   )::text,'UTF8'),'hex');
  end if;
  return jsonb_build_object('items',history_items,'next_cursor',next_token,'as_of',history_asof);
 end if;
 perform private.fail('NOT_FOUND');
end$function$;
