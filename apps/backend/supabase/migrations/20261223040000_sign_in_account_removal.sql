-- Removing an account removes its sign-ins with it. Until now the reference
-- kept every account that had signed in from being removed, which failed the
-- cleanup of the delivery check's own account. A sign-in of an existing
-- account still cannot be deleted.
begin;

alter table private.account_sign_ins drop constraint account_sign_ins_account_id_fkey,
 add constraint account_sign_ins_account_id_fkey foreign key(account_id) references core.accounts(id) on delete cascade;

create or replace function private.account_sign_in_guard() returns trigger
 language plpgsql set search_path='' as $function$
begin
 if tg_op='DELETE' then
  if exists(select 1 from core.accounts a where a.id=old.account_id) then perform private.fail('INTEGRITY_VIOLATION');end if;
  return old;
 end if;
 if new.id<>old.id or new.account_id<>old.account_id or new.at<>old.at
  or new.session_id is not null and new.session_id is distinct from old.session_id then perform private.fail('INTEGRITY_VIOLATION');end if;
 return new;
end$function$;

commit;
