CREATE OR REPLACE FUNCTION private.settings_public_profile(org uuid, center uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare common jsonb;v jsonb;selected jsonb;result jsonb:='{}';label text;zone text;image jsonb;
begin
 if org is null or private.access_mode(org) not in ('normal','grace') then return null;end if;
 begin perform private.require_feature(org,'F25');exception when SQLSTATE 'P0001' then if SQLERRM='PLAN_FEATURE_UNAVAILABLE' then return null;else raise;end if;end;
 select values into common from private.frontend_settings where scope_key='organization:'||org;
 if not coalesce((common->>'public_profile_enabled')::bool,false) then return null;end if;
 if center is null then v:=common;select name into label from core.organizations where id=org;
 else
  if not private.center_accessible(org,center) then return null;end if;
  select name,timezone into label,zone from core.centers where org_id=org and id=center;
  if not found then return null;end if;
  select values into v from private.frontend_settings where scope_key='center:'||org||':'||center;
  if not coalesce((v->>'public_profile_enabled')::bool,false) then return null;end if;
 end if;
 selected:=coalesce(v->'public_fields','[]');
 if selected?'name' then result:=result||jsonb_build_object('name',label);end if;
 if selected?'description' then result:=result||jsonb_build_object('description',coalesce(v->>'description',''));end if;
 if selected?'address' then result:=result||jsonb_build_object('address',coalesce(v->>'address',''));end if;
 if selected?'contact' then result:=result||jsonb_build_object('contact',jsonb_build_object('phone',coalesce(v->>'contact_phone',''),'email',v->'contact_email'));end if;
 if selected?'hours' then result:=result||jsonb_build_object('hours',coalesce(v->'public_hours','[]'));end if;
 -- A center cannot override the organization's brand or reopen a hidden logo.
 if selected?'logo' and coalesce(common->'public_fields','[]')?'logo' then
  select jsonb_build_object('asset',private.settings_media_asset('organization:'||org),'data_base64',replace(encode(a.body,'base64'),E'\n','')) into image
   from private.settings_media_current c join private.settings_media_assets a on a.id=c.asset_id and a.scope_key=c.scope_key where c.scope_key='organization:'||org;
  result:=result||jsonb_build_object('logo',image);
 end if;
 if jsonb_strip_nulls(private.organization_brand_colors(org))<>'{}'::jsonb then result:=result||jsonb_build_object('brand_colors',private.organization_brand_colors(org));end if;
 if selected?'location' then result:=result||jsonb_build_object('location',jsonb_build_object('map_url',v->'map_url','directions',coalesce(v->>'directions','')));end if;
 if selected?'website' then result:=result||jsonb_build_object('website_url',v->'website_url');end if;
 return result;
end$function$;
