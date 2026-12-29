CREATE OR REPLACE FUNCTION private.invitation_dispatch()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg private.invitation_dispatch_config;body text;at text;signing text;anon_key text;
begin
 if session_user::text<>'ftk_ops_invitation' then perform private.fail('FORBIDDEN');end if;
 perform private.cron_history_prune();
 select * into cfg from private.invitation_dispatch_config where singleton and enabled;
 if cfg.singleton is null then return;end if;
 if not private.invitation_dispatch_needed(statement_timestamp()) then return;end if;
 select decrypted_secret into signing from vault.decrypted_secrets where id=cfg.signing_secret_id;
 select decrypted_secret into anon_key from vault.decrypted_secrets where id=cfg.anon_secret_id;
 if signing is null or anon_key is null then perform private.fail('SERVICE_UNAVAILABLE');end if;
 body:=jsonb_build_object('request_id',(private.ops_uuid_bank(1))[1])::text;at:=floor(extract(epoch from clock_timestamp()))::bigint::text;
 perform net.http_post(url:=cfg.backend_origin||'/functions/v1/backend-v1/invitation_delivery_tick',body:=body::jsonb,
  headers:=jsonb_build_object('content-type','application/json','authorization','Bearer '||anon_key,
   'x-ftk-worker-time',at,'x-ftk-worker-signature',encode(extensions.hmac(at||'.'||(body::jsonb->>'request_id'),signing,'sha256'),'hex')),timeout_milliseconds:=60000);
end$function$;
