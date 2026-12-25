begin;

-- A screen opens many reads of one organization at once. These reads were not listed as readers, so
-- each took the organization row FOR UPDATE and every other request of that organization waited for
-- it, up to the statement timeout. They only read, and none locks the organization again later.
-- FOR SHARE still fences suspension, permission changes and every writer until commit.
do $migration$
declare
 definition text := pg_get_functiondef('private.operation_organization_authority(text,jsonb,uuid,uuid,uuid,jsonb,boolean,boolean)'::regprocedure);
 anchor text := $sql$'products_list_v1','person_get_v1','calendar_get_v1','report_export_start_v1'$sql$;
begin
 if cardinality(string_to_array(definition,anchor)) <> 2 then raise exception 'Unexpected organization read lock selection'; end if;
 execute replace(definition,anchor,anchor||$sql$,
  'instructor_agreements_list_v1','instructor_finance_directory_get_v1','instructor_account_get_v1','instructor_offers_list_v1',
  'earnings_list_v1','leads_list_v1','crm_followup_list_v1','report_get_v1','entitlements_get_v1','organization_get_v1',
  'event_list_v1','event_get_v1','settlement_movements_list_v1','settlement_requests_list_v1','settlement_request_get_v1',
  'settlement_authority_get_v1','content_catalog_get_v1','negative_limits_get_v1','member_finance_currencies_get_v1',
  'member_document_contexts_get_v1','organization_billing_tax_get_v1','organization_invoices_list_v1'$sql$);
end$migration$;

commit;
