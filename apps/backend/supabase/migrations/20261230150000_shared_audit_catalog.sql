begin;
-- The existing report content channel carries a bounded JSON dictionary in its text field.
-- Existing jobs remain readable during the first publication; published items are immutable.
create function private.audit_dictionary_complete(d jsonb) returns boolean language plpgsql stable set search_path='' as $$
begin
 if jsonb_typeof(d) is distinct from 'object'
    or jsonb_typeof(d->'labels') is distinct from 'object'
    or jsonb_typeof(d->'headers') is distinct from 'array'
    or jsonb_typeof(d->'weekdays') is distinct from 'array'
    or jsonb_typeof(d->'boolean') is distinct from 'object' then return false;end if;
 if jsonb_array_length(d->'headers')<>15 or jsonb_array_length(d->'weekdays')<>7
    or not (d->'boolean')?&array['true','false'] then return false;end if;
 if exists(select 1 from jsonb_each(d->'labels') x where jsonb_typeof(x.value)<>'object') then return false;end if;
 if exists(select 1 from jsonb_each(d->'labels') x cross join lateral jsonb_each(x.value) l
   where jsonb_typeof(l.value)<>'string' or btrim(l.value#>>'{}')='')
    or exists(select 1 from jsonb_array_elements((d->'headers')||(d->'weekdays')||jsonb_build_array(d#>'{boolean,true}',d#>'{boolean,false}')) v
      where jsonb_typeof(v)<>'string' or btrim(v#>>'{}')='') then return false;end if;
 -- Historical codes still visible in the audit require labels, irrespective of the legacy text.
 if exists(select 1 from private.audit_export_labels l where l.kind<>'export' and not coalesce((d->'labels'->l.kind)?l.code,false))
    or exists(select 1 from private.runtime_operations o where private.audit_operation_visibility(o.name) is not null
      and not coalesce((d#>'{labels,action}')?regexp_replace(o.name,'(_preview|_apply)?_v[0-9]+$',''),false)) then return false;end if;
 return true;
end$$;

do $patch$
declare b text;anchor text:=' elsif channel=''report'' then';
begin
 b:=pg_get_functiondef('private.content_validate(text,text,text,jsonb)'::regprocedure);
 if array_length(string_to_array(b,anchor),1)<>2 then raise exception 'Audit catalog validation anchor drift';end if;
 execute replace(b,anchor,$new$ elsif channel='report' and code='report.audit' then
  if not body?'text' or jsonb_typeof(body->'text') is distinct from 'string' or exists(select 1 from jsonb_object_keys(body) k where k<>'text') then perform private.fail('VALIDATION_FAILED');end if;
  begin
   if not private.audit_dictionary_complete((body->>'text')::jsonb) then perform private.fail('VALIDATION_FAILED');end if;
  exception when invalid_text_representation then perform private.fail('VALIDATION_FAILED');end;
  return;
 elsif channel='report' then$new$);
end$patch$;
alter function private.content_validate(text,text,text,jsonb) stable;

create function private.audit_report_pick(p_org uuid,p_account uuid) returns uuid language plpgsql stable set search_path='' as $$
declare languages text[];chosen uuid;language text;t private.content_templates;
begin
 select array_remove(array[nullif((select s.values->>'language' from private.frontend_settings s where s.scope_key='user:'||p_account),'auto'),
  private.organization_regional_defaults(p_org)->>'application_language',
  private.frontend_settings_defaults('organization')#>>'{regional_defaults,application_language}'],null) into languages;
 foreach language in array languages loop
  t:=private.content_pick('platform','report.audit','report',array[language]);
  if t.id is not null and private.audit_dictionary_complete((t.content->>'text')::jsonb) then chosen:=t.id;exit;end if;
 end loop;
 -- First rollout: keep the existing renderer until an operator publishes the shared catalog.
 -- Once published, an incomplete/unavailable catalog is a controlled failure, never mixed languages.
 if chosen is null and exists(select 1 from private.content_templates c where c.scope_key='platform' and c.code='report.audit' and c.channel='report' and c.state='published') then
  perform private.fail('INTEGRITY_VIOLATION');end if;
 return chosen;
end$$;

create function private.audit_dictionary_label(p_catalog jsonb,p_kind text,p_code text) returns text language sql immutable set search_path='' as $$
 select coalesce(p_catalog->'labels'->p_kind->>p_code,p_code)
$$;
create function private.audit_dictionary_action(p_catalog jsonb,p_action text) returns text language sql immutable set search_path='' as $$
 select case when p_action like '%\_v1' then private.audit_dictionary_label(p_catalog,'action',regexp_replace(p_action,'(_preview|_apply)?_v[0-9]+$','')) else private.audit_dictionary_label(p_catalog,'event',p_action) end
$$;
create function private.audit_dictionary_code(p_catalog jsonb,p_field text,p_code text) returns text language sql immutable set search_path='' as $$
 select coalesce(p_catalog->'labels'->(case when p_field in ('before_cutoff','after_cutoff','no_show','package_usage','effect') then 'value:policy_effect' else 'value:'||p_field end)->>p_code,
  case when p_field like '%state' then p_catalog->'labels'->'state'->>p_code end)
$$;
create function private.audit_dictionary_value(p_catalog jsonb,p_field text,p_value jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select case jsonb_typeof(p_value) when 'boolean' then p_catalog->'boolean'->>(p_value#>>'{}') when 'null' then null
  when 'array' then (select string_agg(private.audit_dictionary_value(p_catalog,p_field,x,p_zone,p_currency),', ' order by n) from jsonb_array_elements(p_value) with ordinality z(x,n))
  else case when p_field like '%\_minor' and p_value#>>'{}' ~ '^-?[0-9]{1,18}$' then private.export_money((p_value#>>'{}')::bigint,p_currency)
   when p_value#>>'{}' ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' and pg_input_is_valid(p_value#>>'{}','timestamp with time zone') then private.export_time((p_value#>>'{}')::timestamptz,p_zone)
   when p_field='weekdays' and p_value#>>'{}' ~ '^[1-7](, ?[1-7])*$' then (select string_agg(p_catalog->'weekdays'->>(btrim(d)::int-1),', ' order by n) from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n))
   -- A comma separated list is named only when each of its parts is known.
   else coalesce(private.audit_dictionary_code(p_catalog,p_field,p_value#>>'{}'),(select case when bool_and(x.label is not null) then string_agg(x.label,', ' order by x.n) end from (select n,private.audit_dictionary_code(p_catalog,p_field,btrim(d)) label from unnest(string_to_array(p_value#>>'{}',',')) with ordinality z(d,n)) x),p_value#>>'{}') end end
$$;
create function private.audit_dictionary_changes(p_catalog jsonb,p_changes jsonb,p_zone text,p_currency text) returns text language sql stable set search_path='' as $$
 select string_agg(private.audit_dictionary_label(p_catalog,'field',c.field)||coalesce(' ('||c.label||')','')||case when c.new_value is null and c.old_value is null then ''
  when c.old_value is null then ': '||c.new_value else ': '||c.old_value||' → '||coalesce(c.new_value,'') end,'; ' order by c.n)
 from (select n,f.field,x->>'label' label,private.audit_dictionary_value(p_catalog,f.field,x->'old_value',p_zone,p_currency) old_value,private.audit_dictionary_value(p_catalog,f.field,x->'new_value',p_zone,p_currency) new_value
  from jsonb_array_elements(coalesce(nullif(p_changes,'null'),'[]')) with ordinality z(x,n)
  -- A rule names its parts by path; the last part is the field.
  cross join lateral (select case when x->>'field' like 'value.%' then regexp_replace(x->>'field','^.*\.','') else x->>'field' end field) f) c
$$;
create function private.audit_catalog_csv(items jsonb,p_org uuid,p_center uuid,p_catalog jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare csv bytea;byte_limit bigint:=private.export_byte_limit(p_org);zone text;
begin
 if p_catalog is null then return private.audit_center_csv(items,p_org,p_center);end if;
 select c.timezone into zone from core.centers c where c.org_id=p_org and c.id=p_center;
 -- Device, location, address and contact values are never written.
 select private.export_csv(array(select jsonb_array_elements_text(p_catalog->'headers')),
  coalesce(jsonb_agg(jsonb_build_array(x->>'id',to_char((x->>'created_at')::timestamptz at time zone zone,'YYYY-MM-DD HH24:MI:SS'),private.audit_dictionary_label(p_catalog,'module',x->>'module'),private.audit_dictionary_action(p_catalog,x->>'action'),
   case x->>'actor_state' when 'system' then private.audit_dictionary_label(p_catalog,'actor','system') when 'deleted' then private.audit_dictionary_label(p_catalog,'actor','deleted') else x->>'actor_display' end,
   private.audit_dictionary_label(p_catalog,'subject',x#>>'{subject,type}'),x#>>'{subject,id}',case when x#>>'{subject,type}'='report_jobs' then private.audit_dictionary_label(p_catalog,'value:report_kind',x->>'subject_title') else x->>'subject_title' end,
   private.audit_dictionary_label(p_catalog,'result',x->>'result'),private.audit_dictionary_label(p_catalog,'state',x->>'operation_state'),x->>'subject_person_display',x->>'reason',x->>'record_code',private.audit_dictionary_changes(p_catalog,x#>'{diff,changes}',zone,coalesce(x#>>'{amount,currency}',(select c->>'new_value' from jsonb_array_elements(case when jsonb_typeof(x#>'{diff,changes}')='array' then x#>'{diff,changes}' else '[]' end) c where c->>'field'='currency' limit 1))),private.audit_dictionary_label(p_catalog,'error',x->>'error_code')) order by n),'[]')) into csv
 from jsonb_array_elements(items) with ordinality visible(x,n);
 if octet_length(csv)>byte_limit then perform private.fail_plan_limit('max_export_bytes',octet_length(csv),byte_limit);end if;
 return jsonb_build_object('body',encode(csv,'base64'),'row_count',jsonb_array_length(items));
end$$;

do $patch$
declare b text;anchor text;
begin
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor:='private.audit_center_csv(coalesce';if array_length(string_to_array(b,anchor),1)<>2 then raise exception 'Audit discovery renderer anchor drift';end if;
 b:=replace(b,anchor,'private.audit_catalog_csv(coalesce');
 anchor:='p_org,p_center) from listed x)';if array_length(string_to_array(b,anchor),1)<>2 then raise exception 'Audit discovery catalog anchor drift';end if;
 execute replace(b,anchor,$a$p_org,p_center,r->'_audit_catalog') from listed x)$a$);
 b:=pg_get_functiondef('private.work_export_start(text,jsonb,uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 anchor:=' centers:=private.work_export_scope(request,p_org,p_center,p_actor);';
 if array_length(string_to_array(b,anchor),1)<>2 then raise exception 'Audit export pin anchor drift';end if;
 execute replace(b,anchor,anchor||$a$
 if p_kind='audit_log' then request:=request||jsonb_build_object('audit_template_id',private.audit_report_pick(p_org,p_account));end if;$a$);
 b:=pg_get_functiondef('private.work_export_build(private.p06_jobs)'::regprocedure);
 anchor:=' made:=private.audit_discovery(filters||';if array_length(string_to_array(b,anchor),1)<>2 then raise exception 'Audit export worker anchor drift';end if;
 execute replace(b,anchor,$a$ if c.request->>'audit_template_id' is not null then
  select filters||jsonb_build_object('_audit_catalog',(t.content->>'text')::jsonb) into filters
  from private.content_templates t where t.id=(c.request->>'audit_template_id')::uuid
   and t.scope_key='platform' and t.code='report.audit' and t.channel='report' and t.state='published'
   and not exists(select 1 from private.content_invalidations i where i.template_id=t.id);
  if filters is null then perform private.fail('INTEGRITY_VIOLATION');end if;
 end if;
 made:=private.audit_discovery(filters||$a$);
end$patch$;

do $grants$
declare f regprocedure;
begin
 foreach f in array array['private.audit_dictionary_complete(jsonb)','private.audit_report_pick(uuid,uuid)',
  'private.audit_dictionary_label(jsonb,text,text)','private.audit_dictionary_action(jsonb,text)','private.audit_dictionary_code(jsonb,text,text)',
  'private.audit_dictionary_value(jsonb,text,jsonb,text,text)','private.audit_dictionary_changes(jsonb,jsonb,text,text)','private.audit_catalog_csv(jsonb,uuid,uuid,jsonb)']::regprocedure[] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);execute format('grant execute on function %s to service_role',f);
 end loop;
end$grants$;
commit;
