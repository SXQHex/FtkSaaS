CREATE OR REPLACE FUNCTION private.notification_delivery_support(org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare reminders boolean:=false;
begin
 if org is not null then
  begin perform private.require_feature(org,'F27');reminders:=true;exception when SQLSTATE 'P0001' then if SQLERRM<>'PLAN_FEATURE_UNAVAILABLE' then raise;end if;end;
 end if;
 return jsonb_build_object(
  'channels',jsonb_build_object('in_app',private.notification_channel_ready('in_app'),'email',private.transactional_email_ready(org),'push',private.notification_channel_ready('push')),
  'mandatory_when_available',jsonb_build_array('security','reservation_result','request_result','cancellation','change','seat_offer','collection','refund','access_change'),
  'transactional_in_app_required',true,'in_app_delayed_by_quiet_hours',false,'in_app_in_digest',false,
  'new_member_marketing_default_enabled',false,'platform_marketing_default_enabled',false,
  'reminders',jsonb_build_object('feature_licensed',reminders,'timing_controls_available',reminders,'new_member_default_enabled',true,'lesson_hours',jsonb_build_array(1,3,24),'default_lesson_hours',24,'package_expiry_days',jsonb_build_array(3,7,14),'default_package_expiry_days',7,'payment_due_days',jsonb_build_array(1,3,7),'default_payment_due_days',3),
  'digest',jsonb_build_object('controls_available',false,'choices',jsonb_build_array('instant','daily','weekly'),'default_frequency','instant','daily_local_time','18:00:00','weekly_weekday',7,'weekly_local_time','18:00:00','timezone_source','user_display_timezone'),
  'quiet_hours',jsonb_build_object('controls_available',org is null or reminders,'new_user_default_enabled',false,'exceptions',jsonb_build_array('security','center_cancellation','near_24h_change','expiring_seat_offer'))
 );
end$function$;
