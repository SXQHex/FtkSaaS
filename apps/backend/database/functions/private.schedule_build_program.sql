CREATE OR REPLACE FUNCTION private.schedule_build_program(org uuid, center uuid, r jsonb, ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c core.classes;tz text;spec jsonb:=r->'schedule';dt date;local_at timestamp;at_time timestamptz;off int;idx int:=21;rows_data jsonb:='[]';resources jsonb;duties jsonb;pid uuid;
begin
 select * into c from core.classes where org_id=org and center_id=center and id=(r->>'class_id')::uuid and state='active';
 if not found then perform private.fail('NOT_FOUND');end if;
 if spec?'timezone' then
  tz:=spec->>'timezone';
  if tz is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=tz) then perform private.fail('VALIDATION_FAILED');end if;
 else select timezone into tz from core.centers where org_id=org and id=center;end if;
 if not spec?'capacity' then
  if not spec?'room_id' then
   spec:=spec||jsonb_build_object('room_id',coalesce(
    (select rm.id from core.center_disciplines cd join core.rooms rm on rm.org_id=org and rm.center_id=center and rm.id=cd.default_room_id and rm.state='active'
     where cd.org_id=org and cd.center_id=center and cd.discipline_id=c.discipline_id and private.starter_selected(org,'room',rm.id)),
    (select case when count(*)=1 then (array_agg(z.id))[1] end from
     (select rm.id from core.rooms rm where rm.org_id=org and rm.center_id=center and rm.state='active' and private.starter_selected(org,'room',rm.id) limit 2) z)));
  end if;
  spec:=spec||jsonb_build_object('capacity',private.studio_capacity(org,center,c.discipline_id,'group',
   jsonb_build_array(jsonb_build_object('kind','room','id',spec->'room_id'))));
 end if;
 if not spec?'duration_minutes' then
  spec:=jsonb_set(spec,'{duration_minutes}',to_jsonb(coalesce((select cd.duration_minutes from core.center_disciplines cd
   where cd.org_id=org and cd.center_id=center and cd.discipline_id=c.discipline_id),private.program_preparation_duration(org,center))));
 end if;

 if spec->>'local_start'!~'^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$' or (spec->>'starts_on')::date>=(spec->>'ends_on')::date then perform private.fail('VALIDATION_FAILED');end if;
 -- Preflight the existing bounded UUID bank before expanding pathological input. Gateway may retry with a larger bank.
 if (spec->>'ends_on')::date-(spec->>'starts_on')::date>cardinality(ids) then raise exception using errcode='54000',message='UUID_BANK_EXHAUSTED';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(spec->'offset_choices','[]')) x group by x->>'date' having count(*)>1)
 or exists(select 1 from jsonb_array_elements(coalesce(spec->'offset_choices','[]')) x where (x->>'date')::date<(spec->>'starts_on')::date or (x->>'date')::date>=(spec->>'ends_on')::date or not extract(isodow from (x->>'date')::date)::int=any(array(select jsonb_array_elements_text(spec->'weekdays')::int))) then perform private.fail('VALIDATION_FAILED');end if;
 pid:=private.new_id(ids,20);
 resources:=case when spec->>'room_id' is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('kind','room','id',spec->>'room_id')) end;
 duties:=private.schedule_defaults(org,c.id,spec->'assignments',coalesce((spec->>'inherit_class_assignments')::bool,true));
 for dt in select d::date from generate_series((spec->>'starts_on')::date::timestamp,((spec->>'ends_on')::date-1)::timestamp,interval '1 day') d
 where extract(isodow from d)::int=any(array(select jsonb_array_elements_text(spec->'weekdays')::int)) loop
  local_at:=dt+(spec->>'local_start')::time;
  select (x->>'offset_minutes')::int into off from jsonb_array_elements(coalesce(spec->'offset_choices','[]')) x where (x->>'date')::date=dt;
  at_time:=private.schedule_local_instant(local_at,tz,off);
  rows_data:=rows_data||jsonb_build_array(jsonb_build_object('id',private.new_id(ids,idx),'class_id',c.id,'program_id',pid,'center_id',center,'discipline_id',c.discipline_id,'format','group',
   'starts_at',at_time,'ends_at',at_time+make_interval(mins=>(spec->>'duration_minutes')::int),'nominal',spec#>'{capacity,nominal}','maximum',spec#>'{capacity,maximum}','category_capacities',spec#>'{capacity,categories}',
   'resources',resources,'assignments',duties,'assignment_mode',case when coalesce((spec->>'inherit_class_assignments')::bool,true) then 'inherit' else 'explicit' end,'_touch',true));idx:=idx+1;
 end loop;
 if jsonb_array_length(rows_data)=0 then perform private.fail('VALIDATION_FAILED');end if;
 return jsonb_build_object('program_id',pid,'class_id',c.id,'timezone',tz,'spec',spec,'rows',rows_data);
end$function$;
