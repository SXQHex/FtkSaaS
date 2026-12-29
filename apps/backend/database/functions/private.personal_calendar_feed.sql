CREATE OR REPLACE FUNCTION private.personal_calendar_feed(r jsonb, ids uuid[], aux jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare link private.personal_calendar_links;person uuid;items jsonb;trace uuid:=private.new_id(ids,1);stamp timestamptz:=clock_timestamp();
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb)->>'role','')<>'service_role' then perform private.fail('FORBIDDEN');end if;
 select * into link from private.personal_calendar_links where token_hash=aux->>'calendar_token_hash' and state='active';if not found then perform private.fail('NOT_FOUND');end if;
 perform 1 from core.accounts a join auth.users u on u.id=a.auth_user_id where a.id=link.account_id and a.state='active' and u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<stamp) for share of a;
 if not found then perform private.fail('NOT_FOUND');end if;
 person:=private.personal_calendar_person(link.org_id,link.account_id,false);
 if link.studio_center_id is not null then perform private.studio_calendar_authorize(link.org_id,person,link.studio_center_id);end if;
 -- Recheck pointer after the org lock; rotate/revoke uses the same lock order.
 perform 1 from private.personal_calendar_links where id=link.id and token_hash=aux->>'calendar_token_hash' and state='active' for share;if not found then perform private.fail('NOT_FOUND');end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'org_id',s.org_id,'version',s.version,'title',coalesce(c.name,d.name),
  'location',z.name||coalesce((select ' / '||string_agg(room.name,' / ' order by room.id) from core.resource_bookings b join core.rooms room on room.org_id=b.org_id and room.id=b.resource_id where b.org_id=s.org_id and b.session_id=s.id and b.resource_kind='room' and b.state='active'),''),
  'starts_at',s.starts_at,'ends_at',s.ends_at) order by s.starts_at,s.id),'[]') into items
 from core.sessions s join core.centers z on z.org_id=s.org_id and z.id=s.center_id join core.disciplines d on d.org_id=s.org_id and d.id=s.discipline_id left join core.classes c on c.org_id=s.org_id and c.id=s.class_id
 where s.org_id=link.org_id and not private.starter_scope_required(s.org_id) and private.starter_session_allowed(s.org_id,s.id,false) and s.state='planned' and s.ends_at>stamp and private.center_accessible(s.org_id,s.center_id) and private.schedule_scope(s.org_id,person,s.center_id)
 and ((s.center_id=link.studio_center_id and s.starts_at>stamp)
 or ('lessons'=any(link.kinds) and exists(select 1 from core.reservations x where x.org_id=s.org_id and x.session_id=s.id and x.person_id=person and x.state='active'))
 or ('duties'=any(link.kinds) and exists(select 1 from core.session_assignments x where x.org_id=s.org_id and x.session_id=s.id and x.person_id=person and x.state='active' and x.duty in ('instructor','assistant') and private.has_role(s.org_id,person,x.duty,s.center_id))));
 return jsonb_build_object('ok',true,'data',jsonb_build_object('items',items,'as_of',stamp),'trace_id',trace);
exception when SQLSTATE 'P0001' then return jsonb_build_object('ok',false,'error',jsonb_build_object('code',SQLERRM,'retryable',false,'trace_id',trace));
end$function$;
