CREATE OR REPLACE FUNCTION private.p07_lifecycle_owner_blocked(account uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from core.accounts a join private.platform_operators m on m.auth_user_id=a.auth_user_id where a.id=$1)
  or exists(select 1 from core.organizations o join core.account_links l on l.org_id=o.id and l.person_id=o.owner_person_id where l.account_id=account and l.state='active' and o.state in ('active','deletion_pending'))
$function$;
