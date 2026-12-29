CREATE OR REPLACE FUNCTION private.p05_document_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare ctx jsonb;target uuid;c uuid;g text;sid uuid;org uuid:=new.org_id;
begin
 if tg_table_name='reservations' then target:=new.person_id;c:=new.center_id;g:='reservation';sid:=new.id;
 elsif tg_table_name='sales' then target:=new.person_id;c:=new.center_id;g:='sale';sid:=new.id;
 elsif tg_table_name='event_registrations' then
  if tg_op='UPDATE' then if new.attendance_result is not distinct from old.attendance_result or new.attendance_result<>'attended' then return new;end if;g:='attendance';else g:='event_registration';end if;
  target:=new.person_id;c:=new.center_id;sid:=new.id;
 else
  if new.result<>'attended' then return new;end if;
  if tg_op='UPDATE' then if new.result is not distinct from old.result then return new;end if;end if;
  select person_id,center_id into target,c from core.reservations where org_id=org and id=new.reservation_id;g:='attendance';sid:=new.reservation_id;
 end if;
 ctx:=jsonb_build_object('gate',g,'subject',jsonb_build_object('type',case when tg_table_name='attendance_entries' then 'reservations' else tg_table_name end,'id',sid));
 if tg_table_name='sales' then
  select jsonb_build_object('gate','sale','subject',jsonb_build_object('type','product_versions','id',p.product_version_id),'purchase_preview_id',p.preview_id) into ctx from private.purchase_document_uses u join private.purchase_documents p on p.preview_id=u.purchase_preview_id where u.sale_id=new.id;
  if ctx is null then ctx:=jsonb_build_object('gate','sale','subject',jsonb_build_object('type','sales','id',new.id));
  elsif exists(select 1 from jsonb_array_elements(private.p05_requirements(org,target,ctx,jsonb_build_object('center_id',c,'product_version_id',new.product_version_id))) x where not (x->>'accepted')::boolean) then perform private.fail('DOCUMENT_REQUIRED');
  else return new;end if;
 end if;
 perform private.p05_assert_documents(org,c,target,ctx);return new;
end$function$;
