CREATE OR REPLACE FUNCTION private.email_event_ingest(r jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare existing private.email_provider_events;
begin
 if jsonb_typeof(r) is distinct from 'object' or (r-array['event_id','provider_reference','kind','occurred_at','payload_hash','cause'])<>'{}'::jsonb
  or r?'cause' and (jsonb_typeof(r->'cause')<>'string' or r->>'cause' not in ('permanent','transient','suppressed') or r->>'kind' not in ('bounced','failed'))
  or jsonb_typeof(r->'event_id') is distinct from 'string' or r->>'event_id' !~ '^[a-zA-Z0-9_-]{1,128}$'
  or jsonb_typeof(r->'provider_reference') is distinct from 'string' or r->>'provider_reference' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  or jsonb_typeof(r->'kind') is distinct from 'string' or r->>'kind' not in ('accepted','delayed','delivered','bounced','complained','failed')
  or jsonb_typeof(r->'payload_hash') is distinct from 'string' or r->>'payload_hash' !~ '^[a-f0-9]{64}$'
  or jsonb_typeof(r->'occurred_at') is distinct from 'string' or not isfinite((r->>'occurred_at')::timestamptz)
  or (r->>'occurred_at')::timestamptz>clock_timestamp()+interval '5 minutes' then perform private.fail('VALIDATION_FAILED');end if;
 insert into private.email_provider_events(event_id,provider_reference,kind,occurred_at,payload_hash,cause)
  values(r->>'event_id',(r->>'provider_reference')::uuid,r->>'kind',(r->>'occurred_at')::timestamptz,r->>'payload_hash',r->>'cause') on conflict(event_id) do nothing;
 select * into existing from private.email_provider_events where event_id=r->>'event_id';
 if existing.payload_hash is distinct from r->>'payload_hash' or existing.provider_reference is distinct from (r->>'provider_reference')::uuid
  or existing.kind is distinct from r->>'kind' or existing.occurred_at is distinct from (r->>'occurred_at')::timestamptz then perform private.fail('IDEMPOTENCY_PAYLOAD_MISMATCH');end if;
 return jsonb_build_object('accepted',true);
end$function$;
