CREATE OR REPLACE FUNCTION private.person_projection(org uuid, target uuid, center uuid, contacts boolean, detail boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
begin
 return (
  with family as materialized (
   select p.id, p.state, p.display_name, p.given_name, p.family_name, p.version,
    case when exists (
     select 1 from core.people child where child.org_id=org and child.merged_into_id=p.id
    ) then private.person_members_from_root(org,p.id) else array[p.id] end as ids
   from core.people requested
   join core.people p on p.org_id=requested.org_id and p.id=case
    when requested.merged_into_id is null then requested.id else private.p07_person_root(org,target) end
   where requested.org_id=org and requested.id=target
  )
  select jsonb_build_object(
   'id', p.id, 'display_name', p.display_name, 'field_policy', private.person_name_field_policy(org,p.id),
   'subscriber_number', (select min(n.number)::text from private.subscriber_numbers n where n.org_id=org and n.person_id=p.id),
   'given_name', p.given_name, 'family_name', p.family_name, 'linked_person_ids', to_jsonb(p.ids),
   'relationships', coalesce((
    select jsonb_agg(jsonb_build_object('center_id',cr.center_id,'kind',cr.kind,'state',cr.state)
                     order by cr.center_id,cr.kind,cr.created_at,cr.id)
    from private.person_center_relationships cr
    where cr.org_id=org and cr.person_id=any(p.ids) and (center is null or cr.center_id=center)
   ), '[]'::jsonb)
  ) || case when contacts then jsonb_build_object(
   'contacts', coalesce((
    select jsonb_agg(jsonb_build_object(
     'kind',c.kind,'value',c.value,'verified_at',c.verified_at,
     'field_policy',private.person_contact_field_policy(org,p.ids,c.kind,c.value,p.state='active')
    ) order by c.created_at,c.id)
    from (
     select distinct on (source.kind,source.value) source.*
     from core.person_contacts source
     where source.org_id=org and not source.account_projection_retired and source.person_id=any(p.ids)
     order by source.kind,source.value,source.verified_at desc nulls last,source.created_at,source.id
    ) c
   ), '[]'::jsonb)
  ) else '{}'::jsonb end
  || case when detail then jsonb_build_object(
   'version', p.version,
   'discipline_relationships', coalesce((
    select jsonb_agg(jsonb_build_object(
     'center_id',pd.center_id,'discipline_id',pd.discipline_id,'kind',pd.kind,'state',pd.state,'version',pd.version
    ) order by pd.center_id,pd.discipline_id,pd.kind,pd.created_at,pd.id)
    from core.person_disciplines pd
    where pd.org_id=org and pd.person_id=any(p.ids) and (center is null or pd.center_id=center)
   ), '[]'::jsonb)
  ) else '{}'::jsonb end
  from family p
 );
end
$function$;
