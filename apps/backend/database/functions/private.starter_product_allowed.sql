CREATE OR REPLACE FUNCTION private.starter_product_allowed(org uuid, product uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.product_versions p where p.org_id=org and p.id=product and private.center_accessible(org,p.center_id)
 and (select count(*) from core.product_scopes sc where sc.org_id=org and sc.product_version_id=p.id)=1
 and exists(select 1 from core.product_scopes sc where sc.org_id=org and sc.product_version_id=p.id and sc.scope_kind='center_discipline' and sc.event_id is null and sc.usage_targets=array['lesson']::text[] and sc.center_id=p.center_id and private.starter_selected(org,'discipline',sc.discipline_id) and exists(select 1 from core.products z join core.disciplines d on d.org_id=z.org_id and d.id=sc.discipline_id where z.org_id=org and z.id=p.product_id and left(p.published_name,length(d.name))=d.name)))
$function$;
