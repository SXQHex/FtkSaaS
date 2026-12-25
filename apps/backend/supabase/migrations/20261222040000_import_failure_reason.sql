-- XREQ-095: say why an import file was refused. The edge function reads and
-- parses the stored file before the database call; when that fails it now
-- passes the reason instead of answering on its own, so the refusal reaches
-- execute_operation and is kept as a rejected (or failed) attempt with the
-- reason. The public error stays VALIDATION_FAILED, or SERVICE_UNAVAILABLE when
-- storage could not be read.
begin;

alter table private.audit_attempts add column failure_reason text
 check (failure_reason in ('file_unreadable','file_format','row_limit','mapping_mismatch','storage_unavailable'));

do $patch$
declare b text;a text;
begin
 -- The import preview refuses a file the edge function could not use.
 b:=pg_get_functiondef('private.p06_import(text,jsonb,uuid,uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$old$if aux->>'import_verified' is distinct from 'true'$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Import failure anchor drift';end if;
 execute replace(b,a,$new$if aux?'import_failure' then
   perform private.fail(case when aux->>'import_failure'='storage_unavailable' then 'SERVICE_UNAVAILABLE' else 'VALIDATION_FAILED' end);
  end if;
  $new$||a);

 -- The attempt row keeps the reason the edge function reported.
 b:=pg_get_functiondef('private.execute_operation(text,jsonb,uuid,uuid,uuid[],jsonb)'::regprocedure);
 a:=$old$perform private.audit_attempt_record(p_operation,r,org,center,actor.id,person,p_session_id,state_name,trace);$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Attempt record anchor drift';end if;
 execute replace(b,a,a||$new$
 if p_operation='import_preview_v1' and p_aux->>'import_failure' in ('file_unreadable','file_format','row_limit','mapping_mismatch','storage_unavailable') then
  update private.audit_attempts set failure_reason=p_aux->>'import_failure' where id=trace;
 end if;$new$);

 -- Center discovery returns the reason with the attempt; the CSV does not.
 b:=pg_get_functiondef('private.audit_discovery(jsonb,uuid,uuid,uuid,uuid)'::regprocedure);
 a:=$old$'recorded'::text result,null::text error_code,$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit failure reason anchor drift (recorded)';end if;
 b:=replace(b,a,a||'null::text failure_reason,');
 a:=$old$ then 'failed' else 'rejected' end,t.error_code,$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit failure reason anchor drift (attempt)';end if;
 b:=replace(b,a,a||'t.failure_reason,');
 a:=$old$a.settings_sections,a.error_code$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit failure reason anchor drift (item)';end if;
 b:=replace(b,a,a||',a.failure_reason');
 a:=$old$-'error_code' order by$old$;
 if cardinality(string_to_array(b,a))<>2 then raise exception 'Audit failure reason anchor drift (csv)';end if;
 execute replace(b,a,$new$-'error_code'-'failure_reason' order by$new$);
end
$patch$;

commit;
