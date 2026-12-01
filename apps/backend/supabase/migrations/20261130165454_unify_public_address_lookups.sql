begin;

-- Native publications use their own organization UUID. Index only older custom
-- publication addresses. Their publication remains the owner of the enabled flag.
create index publications_custom_address on core.publications using hash(lower(slug))
 where slug<>org_id::text;

-- A reservation made by settings survives a rename. A legacy claim can be
-- reused after its last publication leaves the address.
alter table private.public_page_addresses add column managed boolean not null default true;
alter table private.public_page_addresses drop constraint public_page_addresses_slug_check;
alter table private.public_page_addresses add check (not managed or
 (length(slug) between 3 and 63 and slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
  and slug !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'));
grant update(org_id,managed) on private.public_page_addresses to service_role;

create or replace function private.public_page_value(org uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select case when jsonb_typeof(s.values->'public_page')='object' then s.values->'public_page'
  when exists(select 1 from private.public_page_addresses a where a.org_id=$1 and a.managed) then '{"enabled":false}'::jsonb end
 from core.organizations o left join private.frontend_settings s on s.scope_key='organization:'||o.id
 where o.id=$1
$$;

create view private.public_page_routes with (security_invoker=true) as
 select a.slug as lookup_key,a.slug,a.org_id,null::uuid as publication_id,true as published
 from private.public_page_addresses a where a.managed
 union all
 select lower(p.slug),p.slug,p.org_id,p.id,p.published
 from core.publications p where p.slug<>p.org_id::text;
revoke all on private.public_page_routes from public,anon,authenticated;
grant select on private.public_page_routes to service_role;

create or replace function private.settings_public_slug(slug text) returns uuid
language sql stable security invoker set search_path='' as $$
 select c.org_id from (
  select r.org_id from private.public_page_routes r
   where r.lookup_key=lower($1) and r.slug=$1 and r.published
  union
  select o.id from core.organizations o
   where o.id=(case when $1 ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then $1::uuid end)
 ) c where private.public_page_accepts(c.org_id,$1)
 order by c.org_id limit 1
$$;

-- Both writers claim the same unique key. A concurrent claimant either sees
-- the committed owner or retries at stricter isolation. Ordinary publications
-- at the organization UUID never claim an alias.
create function private.claim_public_address(p_org uuid,p_slug text,p_publication uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare lookup text:=lower(p_slug);
begin
 insert into private.public_page_addresses as a(slug,org_id,managed)
 values(case when p_publication is null then p_slug else lookup end,p_org,p_publication is null)
 on conflict(slug) do update set org_id=excluded.org_id,managed=a.managed or excluded.managed
 where a.org_id=excluded.org_id or not a.managed;
 if not found then perform private.fail('RESOURCE_CONFLICT');end if;
 if exists(select 1 from private.public_page_routes r where r.lookup_key=lookup and r.org_id<>p_org
    and (p_publication is null or r.publication_id is distinct from p_publication))
 or exists(select 1 from core.organizations o where o.id<>p_org and o.id=
    case when lookup ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then lookup::uuid end)
 then perform private.fail('RESOURCE_CONFLICT');end if;
end
$$;

create or replace function private.public_page_address_reserve() returns trigger
language plpgsql security invoker set search_path='' as $$
declare org uuid; alias text;
begin
 if new.scope<>'organization' or jsonb_typeof(new.values->'public_page') is distinct from 'object' then return new;end if;
 org:=split_part(new.scope_key,':',2)::uuid;alias:=new.values#>>'{public_page,slug}';
 if tg_op='UPDATE' and new.scope_key=old.scope_key and old.values#>>'{public_page,slug}'=alias then return new;end if;
 perform private.claim_public_address(org,alias,null);
 return new;
end
$$;

create function private.publication_check_custom_address() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 perform private.claim_public_address(new.org_id,new.slug,new.id);
 return new;
end
$$;
create trigger publication_custom_address_insert before insert on core.publications for each row
 when (new.slug<>new.org_id::text) execute function private.publication_check_custom_address();
create trigger publication_custom_address_update before update of slug,org_id on core.publications for each row
 when (new.slug<>new.org_id::text and (old.slug,old.org_id) is distinct from (new.slug,new.org_id))
 execute function private.publication_check_custom_address();

-- Resolve the organization's current page once for a listing. A legacy
-- publication is visible only at its own address; managed pages use their slug.
create function private.publication_address_visible(page jsonb,publication_slug text,wanted text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select case when $1 is null then $2=$3 else $1->'enabled'='true'::jsonb and ($3 is null or $1->>'slug'=$3) end
$$;
create or replace function private.public_page_matches(pub core.publications,slug text) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.publication_address_visible(private.public_page_value(($1).org_id),($1).slug,$2)
$$;

do $listing$
declare target regprocedure; definition text;
 old_sql text:=$old$private.public_page_matches(p,r->>'slug')$old$;
 new_sql text:=$new$private.publication_address_visible((select private.public_page_value(org)),p.slug,r->>'slug')$new$;
begin
 foreach target in array array['private.p04_public(text,jsonb,uuid[],jsonb)'::regprocedure,
                               'private.public_program_page_context(jsonb)'::regprocedure] loop
  definition:=pg_get_functiondef(target);
  if cardinality(string_to_array(definition,old_sql))<>2 then raise exception 'Unexpected public page reader in %',target;end if;
  execute replace(definition,old_sql,new_sql);
 end loop;
end
$listing$;
revoke all on function private.claim_public_address(uuid,text,uuid),private.publication_check_custom_address(),
 private.publication_address_visible(jsonb,text,text) from public,anon,authenticated;
grant execute on function private.claim_public_address(uuid,text,uuid),private.publication_check_custom_address(),
 private.publication_address_visible(jsonb,text,text) to service_role;
commit;
