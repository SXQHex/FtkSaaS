-- XREQ-095: a refused write attempt keeps the amounts, counts and dates of its
-- request (user decision, 22 Dec 2026). The rest of the request body, such as
-- names, contacts and notes, is still not stored. Values are kept only when they
-- have the published shape, and at most 20 per attempt.
begin;

alter table private.audit_attempts add column request_fields jsonb
 check (request_fields is null or (jsonb_typeof(request_fields)='array' and jsonb_array_length(request_fields) between 1 and 20));

create function private.audit_attempt_request_fields(r jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
 with recursive walk(path,leaf,v,depth) as (
  select e.k,e.k,e.v,1 from jsonb_each(case when jsonb_typeof(r)='object' then r end) e(k,v)
  union all
  select w.path||'.'||c.k,c.leaf,c.v,w.depth+1 from walk w cross join lateral (
   select o.k,o.k leaf,o.v from jsonb_each(case when jsonb_typeof(w.v)='object' then w.v end) o(k,v)
   union all
   select (a.n-1)::text,w.leaf,a.v from jsonb_array_elements(case when jsonb_typeof(w.v)='array' then w.v end) with ordinality a(v,n)
  ) c where w.depth<4
 ), kept as (
  select path,v#>>'{}' value from walk
  where jsonb_typeof(v) in ('string','number') and path ~ '^[a-z0-9_.]{1,120}$' and (
   (leaf ~ '_minor$' and v#>>'{}' ~ '^-?(0|[1-9][0-9]{0,18})$')
   or (leaf='currency' and v#>>'{}' ~ '^[A-Z]{3}$')
   or (leaf in ('quantity','capacity','duration_minutes','allowed_negative_credits','days','freeze_days','credits','opening_credits')
       and v#>>'{}' ~ '^-?(0|[1-9][0-9]{0,9})$')
   or ((leaf ~ '(^|_)date$') and v#>>'{}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
   or ((leaf ~ '_at$' or leaf in ('until','requested_start')) and v#>>'{}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,15}(Z|[+-][0-9]{2}:[0-9]{2})$')
  )
  order by path limit 20
 )
 select jsonb_agg(jsonb_build_object('path',path,'value',value) order by path) from kept
$$;

do $patch$
declare b text;a text;
begin
 b:=pg_get_functiondef('private.audit_attempt_record(text,jsonb,uuid,uuid,uuid,uuid,uuid,text,uuid)'::regprocedure);
 a:=$old$error_code,session_id,session_started_at,device)$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Attempt request fields anchor drift (columns)';end if;
 b:=replace(b,a,$new$error_code,session_id,session_started_at,device,request_fields)$new$);
 a:=$old$nullif(btrim(agent),''))$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Attempt request fields anchor drift (values)';end if;
 execute replace(b,a,$new$nullif(btrim(agent),''),private.audit_attempt_request_fields(r))$new$);

 -- Center discovery returns the fields with the attempt; the CSV does not.
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$old$null::text error_code,null::text failure_reason,$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit request fields anchor drift (recorded)';end if;
 b:=replace(b,a,a||'null::jsonb request_fields,');
 a:=$old$t.error_code,t.failure_reason,$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit request fields anchor drift (attempt)';end if;
 b:=replace(b,a,a||'t.request_fields,');
 a:=$old$a.settings_sections,a.error_code,a.failure_reason$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit request fields anchor drift (item)';end if;
 b:=replace(b,a,a||',a.request_fields');
 a:=$old$-'failure_reason' order by$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit request fields anchor drift (csv)';end if;
 execute replace(b,a,$new$-'failure_reason'-'request_fields' order by$new$);
end
$patch$;

revoke all on function private.audit_attempt_request_fields(jsonb) from public,anon,authenticated;
grant execute on function private.audit_attempt_request_fields(jsonb) to service_role;

commit;
