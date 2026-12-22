-- XREQ-096, XREQ-098: package drafts and message templates name their own record
-- instead of failing the whole directory, and the settings sections of the listed rows
-- are read together instead of parsing the field catalogue again for every row.
begin;
create function private.audit_settings_sections(p_operations uuid[]) returns table(operation_id uuid,sections jsonb)
language sql stable security invoker set search_path='' as $$
 with fields as materialized (
  select f->>'scope' scope,f->>'key' field,f->>'group' section from jsonb_array_elements(private.frontend_settings_fields()) f
 ), changed as materialized (
  select h.operation_id,split_part(h.scope_key,':',1) scope,k.field
  from private.frontend_settings_history h cross join lateral jsonb_object_keys(h.before_values||h.after_values) k(field)
  where h.operation_id=any(p_operations) and h.before_values->k.field is distinct from h.after_values->k.field
 )
 select c.operation_id,jsonb_agg(distinct f.section order by f.section) from changed c join fields f on f.scope=c.scope and f.field=c.field group by c.operation_id
$$;
revoke all on function private.audit_settings_sections(uuid[]) from public,anon,authenticated;
grant execute on function private.audit_settings_sections(uuid[]) to service_role;

-- Entity types are exactly the core tables.
create function private.tracking_reference(p_type text,p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('type',p_type,'id',p_id)
 where p_id is not null and (p_type in ('content_templates','product_drafts') or to_regclass('core.'||quote_ident(p_type)) is not null)
$$;
revoke all on function private.tracking_reference(text,uuid) from public,anon,authenticated;
grant execute on function private.tracking_reference(text,uuid) to service_role;

do $patch$
declare b text;x text[];
begin
 b:=pg_get_functiondef('private.audit_visible_events(uuid,uuid,uuid,uuid[])'::regprocedure);
 foreach x slice 1 in array array[
  ['cross join lateral private.audit_subject_scope(p_org,p_center,s.t,s.i) x
 )','cross join lateral private.audit_subject_scope(p_org,p_center,s.t,s.i) x
 ), sections as materialized (
  select x.operation_id,x.sections from private.audit_settings_sections((select array_agg(e.operation_id) from events e where e.t=''accounts'' and e.action in (''settings_update_v1'',''settings_reset_apply_v1''))) x
 )'],
  ['private.audit_settings_sections(e.operation_id)','coalesce(c.sections,''[]''::jsonb)'],
  ['h on h.operation_id=e.operation_id','h on h.operation_id=e.operation_id left join sections c on c.operation_id=e.operation_id']
 ] loop
  if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-096 settings sections anchor %',x[1];end if;
  b:=replace(b,x[1],x[2]);
 end loop;
 execute b;

 -- An operation names the record it wrote, also when that record is a package
 -- draft or a message template, which are not tables of the entity catalogue.
 b:=pg_get_functiondef('private.tracking_directory(jsonb,uuid,uuid,uuid,uuid,uuid,uuid,uuid[])'::regprocedure);
 foreach x slice 1 in array array[
  ['case when q.business_reference is not null and q.result_expires_at>stamp then jsonb_build_object(''type'',q.subject,''id'',q.business_reference) end','case when q.result_expires_at>stamp then private.tracking_reference(q.subject,q.business_reference) end'],
  ['when f.subject_id is not null then jsonb_build_object(''type'',f.subject_table,''id'',f.subject_id) end','else private.tracking_reference(f.subject_table,f.subject_id) end']
 ] loop
  if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 reference type anchor %',x[1];end if;
  b:=replace(b,x[1],x[2]);
 end loop;
 execute b;

 -- A draft of an existing package is shown as that package. A draft without one
 -- has its own center and name. Its name is not published, so only managers see it.
 b:=pg_get_functiondef('private.audit_named_subject(text,text,uuid,jsonb)'::regprocedure);
 x:=array['when p_table=''product_drafts'' then p_diff->>''product_id''','when p_table=''product_drafts'' then coalesce(p_diff->>''product_id'',p_diff#>>''{before,product_id}'')'];
 if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 draft product anchor';end if;
 execute replace(b,x[1],x[2]);
 b:=pg_get_functiondef('private.audit_subject_scope(uuid,uuid,text,uuid)'::regprocedure);
 x:=array[' when p_table=''content_templates'' then',' when p_table=''product_drafts'' then select x.center_id into c from private.product_drafts x where x.org_id=p_org and x.id=p_id;
 when p_table=''content_templates'' then'];
 if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 draft scope anchor';end if;
 b:=replace(b,x[1],x[2]);
 x:=array['''automations'',''segments'',''content_templates'') then ''manager''','''automations'',''segments'',''content_templates'',''product_drafts'') then ''manager'''];
 if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 draft gate anchor';end if;
 execute replace(b,x[1],x[2]);
 b:=pg_get_functiondef('private.audit_subject_label(uuid,text,uuid)'::regprocedure);
 x:=array[' when ''content_templates'' then',' when ''product_drafts'' then select x.terms->>''name'' into title from private.product_drafts x where x.org_id=p_org and x.id=p_id;
 when ''content_templates'' then'];
 if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 draft label anchor';end if;
 execute replace(b,x[1],x[2]);
 -- Writing a draft never changes the package it belongs to.
 b:=pg_get_functiondef('private.audit_facts(text,uuid,uuid,jsonb,text,uuid,jsonb)'::regprocedure);
 x:=array['old_row:=nullif(p_before->''row'',''null'');end if;','old_row:=nullif(p_before->''row'',''null'');end if;
 if p_table=''product_drafts'' then old_row:=null;new_row:=null;end if;'];
 if cardinality(string_to_array(b,x[1]))<>2 then raise exception 'XREQ-098 draft facts anchor';end if;
 execute replace(b,x[1],x[2]);
end
$patch$;
drop function private.audit_settings_sections(uuid);
commit;
