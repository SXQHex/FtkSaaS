-- Staff who may collect a payment read that person's debt, credit and payment
-- history in the same center. Center-wide finance and corrections stay closed.
begin;

create function private.person_finance_reader(org uuid,actor uuid,center uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select $3 is not null and (private.is_manager($1,$2,$3) or private.staff_grant($1,$2,$3,'finance.collect'))
$$;
revoke all on function private.person_finance_reader(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.person_finance_reader(uuid,uuid,uuid) to service_role;

do $patch$
declare change record;target regprocedure;body text;
begin
 for change in select * from (values
  ('p03_finance_read',
   $a$not (center is not null and (private.is_manager(org,person,center)))$a$,
   $b$not private.person_finance_reader(org,person,center)$b$),
  ('member_page_summary',
   $a$ -- finance.collect intentionally does not authorize finance_get/debt disclosure.
 if not (self or org_reader or cm) or$a$,
   $b$ -- A collector reads the debt they collect, with the finance_get boundary.
 if not (self or org_reader or private.person_finance_reader(org,actor,center)) or$b$),
  ('member_profile_payment_page',
   $a$private.is_manager(p_org,p_actor,p_center))
   and exists$a$,
   $b$private.person_finance_reader(p_org,p_actor,p_center))
   and exists$b$)
 ) v(name,anchor,replacement) loop
  select p.oid::regprocedure into strict target from pg_proc p where p.pronamespace='private'::regnamespace and p.proname=change.name;
  body:=pg_get_functiondef(target);
  if cardinality(string_to_array(body,change.anchor))<>2 then raise exception 'Collection debt read anchor drift: %',change.name;end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end$patch$;

notify pgrst,'reload schema';
commit;
