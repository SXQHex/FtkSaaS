begin;

-- Original ledger entries retain their historical person IDs after a merge.
create function private.lesson_limits_for_members(org uuid,center uuid,target uuid,discipline uuid,members uuid[])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 def core.policy_versions; upper_p core.policy_versions; personal core.negative_limit_overrides;
 reserved bigint; consumed bigint; lim bigint;
begin
 select * into def from private.policy_at(org,center,'negative_default',clock_timestamp());
 select * into upper_p from private.policy_at(org,center,'negative_upper',clock_timestamp());
 select * into personal from core.negative_limit_overrides n where n.org_id=org and n.center_id=center
  and n.person_id=private.p07_person_root(org,target) and n.discipline_id=discipline;
 lim:=coalesce(personal.limit_count,(def.value->>'value')::bigint);
 if upper_p.id is not null and lim is not null then lim:=least(lim,(upper_p.value->>'value')::bigint); end if;
 select coalesce(sum(d.quantity) filter(where d.state='reserved'),0),
        coalesce(sum(d.quantity) filter(where d.state='consumed'),0)
 into reserved,consumed from core.credit_deficits d
 where d.org_id=org and d.center_id=center and d.discipline_id=discipline and d.person_id=any(members);
 return jsonb_build_object('override',personal.limit_count,'default_limit',(def.value->>'value')::bigint,
  'upper_limit',(upper_p.value->>'value')::bigint,'effective_limit',lim,'reserved_deficit',reserved,
  'consumed_deficit',consumed,'policy_version_ids',to_jsonb(array_remove(array[def.id,upper_p.id],null)),
  'override_version',personal.version);
end$$;
revoke all on function private.lesson_limits_for_members(uuid,uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function private.lesson_limits_for_members(uuid,uuid,uuid,uuid,uuid[]) to service_role;

create or replace function private.lesson_limits(org uuid,center uuid,target uuid,discipline uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.lesson_limits_for_members(org,center,target,discipline,private.p07_person_members(org,target))
$$;

do $migration$
declare
 definition text:=pg_get_functiondef('private.lesson_row_eligibility(uuid,core.reservations,core.sessions)'::regprocedure);
 vars text:='declare l jsonb;';
 limits text:='l:=private.lesson_limits(org,v.center_id,v.person_id,s.discipline_id);';
 debt text:='private.p07_same_person(org,q.person_id,v.person_id)';
begin
 if cardinality(string_to_array(definition,vars))<>2 or cardinality(string_to_array(definition,limits))<>2
  or cardinality(string_to_array(definition,debt))<>2 then raise exception 'Unexpected lesson eligibility ledger scope'; end if;
 definition:=replace(definition,vars,vars||' members uuid[]:=private.p07_person_members(org,v.person_id);');
 definition:=replace(definition,limits,'l:=private.lesson_limits_for_members(org,v.center_id,v.person_id,s.discipline_id,members);');
 -- Participation debt covers the organization. Lesson deficits keep their center and discipline.
 execute replace(definition,debt,'q.person_id=any(members)');
end$migration$;

commit;
