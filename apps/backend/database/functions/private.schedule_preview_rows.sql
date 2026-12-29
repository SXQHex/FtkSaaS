CREATE OR REPLACE FUNCTION private.schedule_preview_rows(rows_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('session_id',n->'id','interval',jsonb_build_object('starts_at',n->'starts_at','ends_at',n->'ends_at'),
 'resources',n->'resources','assignments',coalesce((select jsonb_agg(a-'origin_class_assignment_id' order by a->>'person_id',a->>'duty') from jsonb_array_elements(n->'assignments') a),'[]'::jsonb),
 'capacity',jsonb_build_object('total',n->'nominal','categories',n->'category_capacities'))||case when n?'room_warning' then jsonb_build_object('room_warning',n->'room_warning') else '{}'::jsonb end
 ||case when n?'outside_weekly_hours' then jsonb_build_object('outside_weekly_hours',n->'outside_weekly_hours') else '{}'::jsonb end
 ||case when n ? 'expected_version' then jsonb_build_object('expected_version',n->'expected_version') else '{}'::jsonb end order by (n->>'starts_at')::timestamptz,n->>'id'),'[]'::jsonb)
 from jsonb_array_elements(rows_data) n
$function$;
