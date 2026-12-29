CREATE OR REPLACE FUNCTION private.account_sessions_page(r jsonb, account uuid, current_session uuid, history boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_variable
declare c jsonb;rows jsonb;next text;kind text:=case when history then 'history' else 'sessions' end;auth_id uuid;until_at timestamptz;after_at timestamptz;after_id uuid;
begin
 c:=private.account_session_page_cursor(r->>'cursor',account,kind);until_at:=(c->>'as_of')::timestamptz;after_at:=(c->>'at')::timestamptz;after_id:=(c->>'id')::uuid;
 if history then
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'at',e.at,'action',e.action,'session_id',e.session_id,'affected_count',e.affected_count) order by e.at desc,e.id desc),'[]') into rows
  from(select * from private.account_security_events e where e.account_id=account and e.at<=until_at and (after_at is null or (e.at,e.id)<(after_at,after_id)) order by e.at desc,e.id desc limit 51)e;
 else
  select a.auth_user_id into auth_id from core.accounts a where a.id=account;
  select coalesce(jsonb_agg(jsonb_build_object('session_id',s.id,'current',s.id=current_session,'created_at',s.created_at,
   'last_refreshed_at',coalesce((to_jsonb(s)->>'refreshed_at')::timestamptz,s.updated_at,s.created_at),'expires_at',s.not_after,
   'aal',case when to_jsonb(s)->>'aal' in ('aal1','aal2') then to_jsonb(s)->>'aal' else null end,
   'user_agent',left(regexp_replace(to_jsonb(s)->>'user_agent','[[:cntrl:]]',' ','g'),400),'label',l.label,'version',coalesce(l.version,0),'location',private.session_location_view(place.country,place.city,place.asn,place.provider,place.country_changed)) order by s.created_at desc,s.id desc),'[]') into rows
  from(select * from auth.sessions s where s.user_id=auth_id and (s.not_after is null or s.not_after>clock_timestamp()) and s.created_at<=until_at and (after_at is null or (s.created_at,s.id)<(after_at,after_id)) order by s.created_at desc,s.id desc limit 51)s
  left join private.account_session_labels l on l.session_id=s.id and l.account_id=account
  left join private.account_session_locations place on place.session_id=s.id and place.account_id=account;
 end if;
 if jsonb_array_length(rows)>50 then
  rows:=rows-50;
  next:=encode(convert_to(jsonb_build_object('scope',md5(account::text||':'||kind),'at',case when history then rows#>>'{49,at}' else rows#>>'{49,created_at}' end,'id',case when history then rows#>>'{49,id}' else rows#>>'{49,session_id}' end,'as_of',until_at)::text,'UTF8'),'hex');
 end if;
 return jsonb_build_object('items',rows,'next_cursor',next,'as_of',until_at);
end$function$;
