CREATE OR REPLACE FUNCTION private.work_report_csv(rows jsonb, columns jsonb, max_bytes bigint)
 RETURNS bytea
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare fields text[];header text;
begin
 if jsonb_typeof(columns)<>'array' or jsonb_array_length(columns)<1 or jsonb_array_length(columns)>10 or exists(select 1 from jsonb_array_elements_text(columns) c where c not in ('group_key','center_id','person_id','currency','count','amount_minor','credits','basis_count','ratio_bps','subscriber_number','period_start','product_version_id','product_name','display_name','session_id','session_name','discipline_id','class_id','due_at','last_payment_at','timed_count','session_count')) then perform private.fail('VALIDATION_FAILED');end if;
 select array_agg(value order by n),string_agg(value,',' order by n) into fields,header
 from jsonb_array_elements_text(columns) with ordinality c(value,n);
 return private.report_csv_bytes(rows,fields,header,max_bytes);
end
$function$;
