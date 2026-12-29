CREATE OR REPLACE FUNCTION private.p07_privacy_progress(scopes jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO ''
AS $function$
 select scopes #- '{auth,residue_erasure,checked_at}' #- '{auth,residue_erasure,pass_rows}'
  #- '{database,security_history,pass_rows}' #- '{database,organization_contacts,pass_rows}'
  #- '{database,organization_operational,invitation_rows}' #- '{database,organization_operational,activity_rows}'
  #- '{database,organization_deliveries,context_rows}'
  #- '{database,organization_contact_projections,removed_rows}'
$function$;
