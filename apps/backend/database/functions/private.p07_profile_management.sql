CREATE OR REPLACE FUNCTION private.p07_profile_management(r jsonb, account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare data jsonb;ver bigint;identity jsonb;at timestamptz:=clock_timestamp();
begin
 if r->>'org_id' is not null or r->>'center_id' is not null or r#>>'{selector,operation}' is distinct from 'account_profile_update_v1' then perform private.fail('VALIDATION_FAILED');end if;
 if r?'entity' and r->'entity'<>'null'::jsonb and r->'entity' is distinct from jsonb_build_object('type','accounts','id',account) then perform private.fail('NOT_FOUND');end if;
 select version into ver from core.accounts where id=account;
 identity:=private.account_identity_view(account);
 data:=jsonb_build_object('operation','account_profile_update_v1','entity',jsonb_build_object('type','accounts','id',account),'exists',true,'state','active','versions',jsonb_build_array(jsonb_build_object('entity',jsonb_build_object('type','accounts','id',account),'version',ver)),'as_of',at,'current',jsonb_build_object('operation','account_profile_update_v1','values',jsonb_build_object('display_name',private.p07_profile(account),'photo',private.settings_media_asset('user:'||account),'gender',(select n.gender from private.account_identity_names n where n.account_id=account),'unverified_phone',identity->'unverified_phone','given_name',identity->'given_name','family_name',identity->'family_name')));
 return jsonb_build_object('data',jsonb_build_object('items',jsonb_build_array(data),'next_cursor',null,'as_of',at),'primary_id',account,'subject','accounts');
end$function$;
