CREATE OR REPLACE FUNCTION private.report_csv_bytes(rows jsonb, fields text[], header text, max_bytes bigint)
 RETURNS bytea
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
 lines text[] := array[header];
 bytes_used bigint := octet_length(header) + 2;
 item jsonb;
 field text;
 line text;
begin
 if header is null then return null; end if;
 if bytes_used > max_bytes then perform private.fail_plan_limit('max_export_bytes',null,max_bytes); end if;
 for item in select value from jsonb_array_elements(rows) loop
  line := '';
  foreach field in array fields loop
   line := line || case when line = '' then '' else ',' end || private.p06_csv_cell(item->>field);
  end loop;
  bytes_used := bytes_used + octet_length(line) + 2;
  if bytes_used > max_bytes then perform private.fail_plan_limit('max_export_bytes',null,max_bytes); end if;
  lines := array_append(lines,line);
 end loop;
 return convert_to(array_to_string(lines,E'\r\n') || E'\r\n','UTF8');
end $function$;
