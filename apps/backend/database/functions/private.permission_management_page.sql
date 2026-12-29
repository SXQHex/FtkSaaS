CREATE OR REPLACE FUNCTION private.permission_management_page(r jsonb, org uuid, center uuid, account uuid, auth_id uuid, session_id uuid, person uuid, owner uuid, cm boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 k jsonb:=r#>'{selector,key}';
 op constant text:='permission_set_v1';
 target uuid:=(k->>'person_id')::uuid;
 permission_code text:=k->>'permission';
 summary boolean:=coalesce(k->'permission_summary'='true'::jsonb,false);
 target_person core.people;
 choice core.permission_overrides;
 target_staff boolean;
 target_instructor boolean;
 target_manager boolean;
 vals jsonb;
 stamp timestamptz:=clock_timestamp();
 entity jsonb;
begin
 if k->>'directory'='center' then
  if center is null or r->>'operation' is distinct from op or r#>>'{selector,operation}' is distinct from op
    or coalesce(r->'entity','null'::jsonb)<>'null'::jsonb or k<>'{"directory":"center"}'::jsonb then
   perform private.fail('VALIDATION_FAILED');
  end if;
  perform private.management_center_command_authorize(op,jsonb_build_object('org_id',org,'center_id',center),
   org,center,account,auth_id,session_id,person,owner,cm);
  return private.team_permission_matrix(r,org,center,account,person);
 end if;
 if center is null or r->>'operation' is distinct from op or r#>>'{selector,operation}' is distinct from op
  or summary=(permission_code is not null) then perform private.fail('VALIDATION_FAILED');end if;
 perform private.management_center_command_authorize(op,jsonb_build_object('org_id',org,'center_id',center)||k,
  org,center,account,auth_id,session_id,person,owner,cm);

 if summary then target:=private.p07_person_root(org,target);end if;
 target_staff:=private.has_role(org,target,'staff',center);
 if not summary and (permission_code<>all(private.settable_team_permissions())
  or (permission_code=any(private.staff_only_permissions()) and not target_staff)) then
  perform private.fail('FORBIDDEN');
 end if;
 select * into target_person from core.people p where p.org_id=org and p.id=target;
 if not found then perform private.fail('NOT_FOUND');end if;
 target_instructor:=private.has_role(org,target,'instructor',center);
 target_manager:=private.is_manager(org,target,center);
 if permission_code='sale.discount' and not target_manager and (target_staff or target_instructor) then perform private.fail('FORBIDDEN');end if;
 if not (target_staff or target_instructor or ((summary or permission_code='sale.discount') and target_manager)) then
  perform private.fail('ACCOUNT_LINK_REQUIRED');
 end if;
 entity:=jsonb_build_object('type','people','id',target);
 if coalesce(r->'entity','null'::jsonb)<>'null'::jsonb and r->'entity'<>entity then perform private.fail('NOT_FOUND');end if;

 if summary then
  vals:=jsonb_build_object('person_id',target,'permission_overrides',
   private.team_permission_overrides(org,center,target,target_staff,target_instructor,target_manager));
 else
  select * into choice from core.permission_overrides o
  where o.org_id=org and o.center_id=center and o.person_id=target and o.permission=permission_code;
  vals:=k||jsonb_build_object('override_exists',choice.id is not null)
   ||case when choice.id is null then '{}'::jsonb else jsonb_build_object('enabled',choice.enabled) end;
 end if;

 return private.p06_page(jsonb_build_array(jsonb_build_object(
  'operation',op,'entity',entity,'exists',true,'state',target_person.state,
  'versions',jsonb_build_array(jsonb_build_object('entity',entity,'version',target_person.version)),
  'as_of',stamp,'current',jsonb_build_object('operation',op,'values',vals)
 )),r->'page',md5(jsonb_build_object('account',account,'request',r-'page'-'request_id')::text),stamp);
end$function$;
