CREATE OR REPLACE FUNCTION private.work_templates_available(org uuid, account uuid, person uuid, center uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare skey text;doc private.frontend_settings;value jsonb;kind text;source jsonb;reports jsonb:='[]';imports jsonb:='[]';scope text;
begin
 if org is null or person is null or private.access_mode(org) not in ('normal','grace') then return jsonb_build_object('reports',reports,'imports',imports);end if;
 foreach scope in array array['member','center','organization'] loop
  if scope='center' and center is null then continue;end if;
  skey:=case scope when 'member' then 'member:'||org||':'||account when 'center' then 'center:'||org||':'||center else 'organization:'||org end;
  select * into doc from private.frontend_settings where scope_key=skey;
  foreach kind in array array['report','import'] loop
   for value in select * from jsonb_array_elements(coalesce(private.settings_effective_values(doc.scope_key,doc.values)->case kind when 'report' then 'report_templates' else 'import_templates' end,'[]')) loop
    begin perform private.work_template_request(kind,value,'{}',org,center,person);exception when SQLSTATE 'P0001' then continue;end;
    source:=jsonb_build_object('scope',scope,'key',value->>'key','version',doc.version)||case when scope='center' then jsonb_build_object('center_id',center) else '{}'::jsonb end;
    if kind='report' then reports:=reports||jsonb_build_array(jsonb_build_object('source',source,'template',value));else imports:=imports||jsonb_build_array(jsonb_build_object('source',source,'template',value));end if;
   end loop;
  end loop;
 end loop;
 return jsonb_build_object('reports',reports,'imports',imports);
end$function$;
