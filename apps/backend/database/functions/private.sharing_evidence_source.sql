CREATE OR REPLACE FUNCTION private.sharing_evidence_source(r jsonb, account uuid, person uuid, before_values jsonb, after_values jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare field text;notice jsonb;prior jsonb;link core.account_links;accepted boolean;result jsonb:='[]';
begin
 if r->>'scope'<>'member' then return result;end if;
 select * into link from core.account_links l where l.org_id=(r->>'org_id')::uuid and l.account_id=account and l.person_id=person and l.state='active' and l.verified_at is not null;
 foreach field in array array['profile_visible','photo_visible','email_visible','phone_visible'] loop
  if not coalesce(r->'patch' ? field,false) and before_values->field is not distinct from after_values->field then continue;end if;
  accepted:=coalesce((after_values->>field)::boolean,false);
  if accepted then
   -- History/reset cannot generate a new positive decision from an old snapshot.
   if not coalesce(r->'patch' ? field,false) then perform private.fail('VALIDATION_FAILED');end if;
   select n into notice from jsonb_array_elements(private.sharing_notice_views((r->>'org_id')::uuid,account)) n where n->>'field'=field;
   if notice is null then perform private.fail('POLICY_NOT_CONFIGURED');end if;
  else
   prior:=private.sharing_latest_consent((r->>'org_id')::uuid,account,field);
   notice:=jsonb_build_object('content',prior->'content','notice_hash',prior->'notice_hash','notice_revision',prior->'notice_revision');
  end if;
  if link.id is null then perform private.fail('ACCOUNT_LINK_REQUIRED');end if;
  result:=result||jsonb_build_array(jsonb_build_object('field',field,'purpose','participant_'||replace(field,'_visible',''),'accepted',accepted,'org_id',(r->>'org_id')::uuid,'person_id',person,'account_link_id',link.id,
   'link_verified_at',link.verified_at,'audience','confirmed_participants','channel','in_app','occurred_at',clock_timestamp(),
   'content',notice->'content','notice_hash',notice->'notice_hash','notice_revision',notice->'notice_revision'));
 end loop;return result;
end$function$;
