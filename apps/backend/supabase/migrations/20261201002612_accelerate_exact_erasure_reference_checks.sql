begin;

-- Every full UUID contains its first eight hex digits and the following hyphen.
-- A small set of these literals can reject unrelated rows before the exact scan.
create function private.erasure_reference_prefixes(ids uuid[]) returns text[]
language sql immutable strict parallel safe security invoker set search_path='' as $$
 select case when count(*) between 1 and 8 then array_agg('%'||prefix||'%' order by prefix) end
 from (select distinct left(id::text,9) as prefix from unnest(ids) id where id is not null limit 9) p
$$;
create function private.erasure_reference_match(row_text text, pattern text, prefixes text[]) returns boolean
language sql immutable parallel safe security invoker set search_path='' as $$
 select case when prefixes is null or row_text like any(prefixes) then row_text ~ pattern else false end
$$;
revoke all on function private.erasure_reference_prefixes(uuid[]),private.erasure_reference_match(text,text,text[])
 from public,anon,authenticated;
grant execute on function private.erasure_reference_prefixes(uuid[]),private.erasure_reference_match(text,text,text[])
 to service_role;

do $migration$
declare
 source text:=pg_get_functiondef('private.organization_live_database_erasure'::regproc);
 prior text;
begin
 prior:=$prior$scope_pattern text;erasures_pattern text;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_erasure definition';
 end if;
 source:=replace(source,prior,$updated$scope_pattern text;erasures_pattern text;scope_prefixes text[];erased_prefixes text[];$updated$);
 prior:=$prior$ scope_pattern:=array_to_string(references_ids,'|');$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_erasure definition';
 end if;
 source:=replace(source,prior,$updated$ scope_pattern:=array_to_string(references_ids,'|');
 scope_prefixes:=private.erasure_reference_prefixes(references_ids);
 erased_prefixes:=private.erasure_reference_prefixes(erased_ids);$updated$);
 prior:=$prior$where lower(to_jsonb(r)::text)~$1 and not coalesce$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_erasure definition';
 end if;
 source:=replace(source,prior,$updated$where private.erasure_reference_match(lower(to_jsonb(r)::text),$1,$13) and not coalesce$updated$);
 prior:=$prior$notification_ids,default_ids,initial_policy;
  if found_residual$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_erasure definition';
 end if;
 source:=replace(source,prior,$updated$notification_ids,default_ids,initial_policy,scope_prefixes;
  if found_residual$updated$);
 prior:=$prior$where lower(to_jsonb(r)::text)~$1)',qualified)
   into found_residual using erasures_pattern;$prior$;
 if (length(source)-length(replace(source,prior,'')))/length(prior)<>1 then
  raise exception 'Unexpected organization_live_database_erasure definition';
 end if;
 source:=replace(source,prior,$updated$where private.erasure_reference_match(lower(to_jsonb(r)::text),$1,$2))',qualified)
   into found_residual using erasures_pattern,erased_prefixes;$updated$);
 execute source;
end $migration$;

commit;
