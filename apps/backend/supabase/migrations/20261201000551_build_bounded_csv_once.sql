begin;

create function private.report_csv_bytes(rows jsonb, fields text[], header text, max_bytes bigint)
returns bytea language plpgsql immutable security invoker set search_path='' as $$
declare
 lines text[] := array[header];
 bytes_used bigint := octet_length(header) + 2;
 item jsonb;
 field text;
 line text;
begin
 if header is null then return null; end if;
 if bytes_used > max_bytes then perform private.fail('PLAN_LIMIT_REACHED'); end if;
 for item in select value from jsonb_array_elements(rows) loop
  line := '';
  foreach field in array fields loop
   line := line || case when line = '' then '' else ',' end || private.p06_csv_cell(item->>field);
  end loop;
  bytes_used := bytes_used + octet_length(line) + 2;
  if bytes_used > max_bytes then perform private.fail('PLAN_LIMIT_REACHED'); end if;
  lines := array_append(lines,line);
 end loop;
 return convert_to(array_to_string(lines,E'\r\n') || E'\r\n','UTF8');
end $$;
revoke all on function private.report_csv_bytes(jsonb,text[],text,bigint) from public,anon,authenticated;
grant execute on function private.report_csv_bytes(jsonb,text[],text,bigint) to service_role;

CREATE OR REPLACE FUNCTION private.work_report_csv(rows jsonb, columns jsonb, max_bytes bigint)
 RETURNS bytea
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare fields text[];header text;
begin
 if jsonb_typeof(columns)<>'array' or jsonb_array_length(columns)<1 or jsonb_array_length(columns)>10 or exists(select 1 from jsonb_array_elements_text(columns) c where c not in ('group_key','center_id','person_id','currency','count','amount_minor','credits','basis_count','ratio_bps','subscriber_number','period_start','product_version_id','product_name','display_name','session_id','session_name')) then perform private.fail('VALIDATION_FAILED');end if;
 select array_agg(value order by n),string_agg(value,',' order by n) into fields,header
 from jsonb_array_elements_text(columns) with ordinality c(value,n);
 return private.report_csv_bytes(rows,fields,header,max_bytes);
end
$function$;

do $migration$
declare
 source text:=pg_get_functiondef('private.p06_worker_execute'::regproc);
 prior text;
begin
 prior:=$prior$   body:=(private.content_render(private.content_pick('platform','report.headers','report',private.content_languages(org,c.person_id,'notification')),'{}')->>'text')||E'\r\n';
   for item in select value from jsonb_array_elements(rows) loop
    line:='';foreach field in array array['group_key','center_id','person_id','currency','count','amount_minor','credits','basis_count','ratio_bps','subscriber_number'] loop line:=line||case when line='' then '' else ',' end||private.p06_csv_cell(item->>field);end loop;
    body:=body||line||E'\r\n';if octet_length(body)>cfg.max_export_bytes then perform private.fail('PLAN_LIMIT_REACHED');end if;
   end loop;
   bin:=convert_to(body,'UTF8');if octet_length(bin)>cfg.max_export_bytes then perform private.fail('PLAN_LIMIT_REACHED');end if;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$   bin:=private.report_csv_bytes(rows,
    array['group_key','center_id','person_id','currency','count','amount_minor','credits','basis_count','ratio_bps','subscriber_number'],
    private.content_render(private.content_pick('platform','report.headers','report',private.content_languages(org,c.person_id,'notification')),'{}')->>'text',
    cfg.max_export_bytes);$updated$);
 prior:=$prior$token text;body text;bin bytea;field text;item jsonb;line text;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected p06_worker_execute definition';
 end if;
 source:=replace(source,prior,$updated$token text;bin bytea;$updated$);
 execute source;
end $migration$;

create function private.settings_media_metadata(asset_id uuid, mime text, bytes integer, checksum text) returns jsonb
 language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('id',asset_id,'mime',mime,'bytes',bytes,'checksum',checksum)
$$;
revoke all on function private.settings_media_metadata(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function private.settings_media_metadata(uuid,text,integer,text) to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.settings_media_asset'::regproc);
 prior text;
begin
 prior:=$prior$jsonb_build_object('id',a.id,'mime',a.mime,'bytes',octet_length(a.body),'checksum',a.checksum)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected settings_media_asset definition';
 end if;
 source:=replace(source,prior,$updated$private.settings_media_metadata(a.id,a.mime,octet_length(a.body),a.checksum)$updated$);
 execute source;
end $migration$;

do $migration$
declare
 source text:=pg_get_functiondef('private.settings_media_get'::regproc);
 prior text;
begin
 prior:=$prior$'asset',private.settings_media_asset(skey)$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected settings_media_get definition';
 end if;
 source:=replace(source,prior,$updated$'asset',private.settings_media_metadata(a.id,a.mime,octet_length(a.body),a.checksum)$updated$);
 execute source;
end $migration$;

commit;
