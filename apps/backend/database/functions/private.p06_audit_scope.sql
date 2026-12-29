CREATE OR REPLACE FUNCTION private.p06_audit_scope(r jsonb, org uuid, center uuid, actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare typ text:=r#>>'{subject,type}';sid uuid:=(r#>>'{subject,id}')::uuid;row_data jsonb;c uuid;financial bool;
begin
 if typ not in ('organizations','centers','rooms','people','center_relationships','sessions','reservations','attendance_entries','sales','debts','cash_movements','earnings','leads','crm_activities','documents','document_versions','notifications','report_jobs','import_jobs','import_rows','files','products','product_versions','role_assignments','policy_versions','classes','events','event_registrations','lesson_requests','entitlement_accounts','entitlement_movements','freezes','attendance_closures') then perform private.fail('NOT_FOUND');end if;
 execute format('select to_jsonb(t) from core.%I t where t.org_id=$1 and t.id=$2',typ) into row_data using org,sid;
 if row_data is null then perform private.fail('NOT_FOUND');end if;
 c:=case when typ='centers' then sid when typ in ('documents','role_assignments') then (row_data->>'scope_center_id')::uuid
  when typ in ('entitlement_accounts','entitlement_movements','freezes') then (select s.center_id from core.sales s where s.org_id=org and s.id=(row_data->>'sale_id')::uuid)
  else (row_data->>'center_id')::uuid end;
 if typ='people' and center is not null and exists(select 1 from private.person_center_relationships where org_id=org and center_id=center and person_id=sid) then c:=center;end if;
 if center is not null and c is distinct from center then perform private.fail('NOT_FOUND');end if;
 if c is null then if not private.is_org_reader(org,actor) then perform private.fail('FORBIDDEN');end if;
 else
  perform private.assert_center(org,c);
  if not private.is_org_reader(org,actor) and not private.is_manager(org,actor,c) and not private.p06_granted(org,actor,c,'report.read') then perform private.fail('FORBIDDEN');end if;
 end if;
 financial:=typ in ('sales','debts','cash_movements','earnings');
 if financial and not private.is_org_reader(org,actor) and not private.is_manager(org,actor,c) and not private.p06_granted(org,actor,c,'finance.read') then perform private.fail('FORBIDDEN');end if;
end$function$;
