-- Başvuru formlarında tek kanal web formudur; kullanılmayan alım nesneleri kalkar.
begin;
set local lock_timeout='5s';
do $guard$begin
 if exists(select 1 from private.crm_intake_forms where channel<>'web_form') or exists(select 1 from core.public_applications where provider_lead_id is not null) or exists(select 1 from private.crm_meta_notifications) or exists(select 1 from private.crm_provider_receiver_scopes) then raise exception 'Unexpected non-web intake data';end if;
end$guard$;
drop function private.crm_meta_status(text,text);
drop function private.crm_meta_retry(uuid,uuid,int);
drop function private.crm_meta_complete(uuid,uuid,jsonb,uuid[]);
drop function private.crm_meta_claim(text,text,uuid,int);
drop function private.crm_meta_enqueue(jsonb,uuid[]);
drop function private.crm_provider_authorize(text,text,text);
drop function private.crm_provider_submit(jsonb,uuid[]);
drop table private.crm_meta_lease_tokens;
drop table private.crm_meta_notifications;
drop table private.crm_provider_receiver_scopes;
drop index private.crm_provider_form_route;
alter table private.crm_intake_forms drop constraint crm_provider_form_identity,drop constraint crm_intake_forms_channel_check,drop column external_form_id,drop column external_page_id,
 add constraint crm_intake_forms_channel_check check(channel='web_form');
drop index core.crm_provider_delivery;
alter table core.public_applications drop constraint crm_application_verification,drop column provider_lead_id,drop column provider_payload_hash,
 add constraint crm_application_verification check((import_row_id is null)=(bot_verified_at is not null));
revoke usage on schema private from ftk_crm_ingress_worker;
drop role ftk_crm_ingress_worker;
commit;
