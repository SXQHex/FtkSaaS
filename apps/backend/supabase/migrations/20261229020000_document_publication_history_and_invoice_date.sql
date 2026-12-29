begin;
do $edit$
declare edit record;src text;fn regprocedure;
begin
 for edit in select * from (values
  -- A publication preview lists only the bookings still ahead or waiting for attendance. Finished
  -- ones made the list, its approval and its proof grow with every lesson held.
  ('p05_publication_affected',$old$core.reservations v where v.org_id=org and v.state in ('active','completed')$old$,
   $new$core.reservations v where v.org_id=org and (v.state='active' or v.state='completed' and exists(select 1 from core.sessions s where s.org_id=org and s.id=v.session_id and s.ends_at>statement_timestamp()))$new$),
  ('p05_publication_affected',$old$core.event_registrations v where v.org_id=org and v.state in ('active','completed')$old$,
   $new$core.event_registrations v where v.org_id=org and (v.state='active' or v.state='completed' and exists(select 1 from core.events e where e.org_id=org and e.id=v.event_id and e.ends_at>statement_timestamp()))$new$),
  -- A document cannot apply to a lesson or event that was booked and over before it was published,
  -- so correcting that attendance later needs neither an acceptance nor a stored protection.
  ('p05_assert_documents',$old$and p.subject_id=(ctx#>>'{subject,id}')::uuid)))$old$,
   $new$and p.subject_id=(ctx#>>'{subject,id}')::uuid)
  or ctx->>'gate'='attendance' and exists(select 1 from core.document_versions d where d.org_id=org and d.id=(x->>'version_id')::uuid and (
   ctx#>>'{subject,type}'='reservations' and exists(select 1 from core.reservations v join core.sessions s on s.org_id=org and s.id=v.session_id
    where v.org_id=org and v.id=(ctx#>>'{subject,id}')::uuid and v.person_id=target and v.created_at<d.effective_at and s.ends_at<=d.effective_at)
   or ctx#>>'{subject,type}'='event_registrations' and exists(select 1 from core.event_registrations v join core.events e on e.org_id=org and e.id=v.event_id
    where v.org_id=org and v.id=(ctx#>>'{subject,id}')::uuid and v.person_id=target and v.created_at<d.effective_at and e.ends_at<=d.effective_at)))))$new$),
  ('execute_operation',$old$ when 'platform_invoice_upload_prepare_v1' then
$old$,$new$ when 'platform_invoice_upload_prepare_v1' then
  if (r->>'issued_on')::date>(clock_timestamp() at time zone 'Europe/Istanbul')::date then perform private.fail('VALIDATION_FAILED');end if;
$new$)
 ) x(name,prior,replacement) loop
  select p.oid into strict fn from pg_catalog.pg_proc p where p.pronamespace='private'::regnamespace and p.proname=edit.name;
  src:=pg_get_functiondef(fn);
  if array_length(string_to_array(src,edit.prior),1)<>2 then raise exception 'Unexpected source in %: %',fn,left(edit.prior,70);end if;
  execute replace(src,edit.prior,edit.replacement);
 end loop;
end$edit$;
commit;
