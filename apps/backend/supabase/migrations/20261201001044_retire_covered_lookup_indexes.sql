begin;

-- Match the physical B-tree prefix, including comparison, collation and sort
-- options. Never replace the index behind a constraint, replica identity or CLUSTER.
do $verify$
declare pair record;
begin
 for pair in select * from (values
  ('core.ix_242_event_registrations'::regclass,'core.qe01_registration_scope'::regclass),
  ('core.ix_40_merge_approvals'::regclass,'core.p07_merge_center'::regclass),
  ('core.ix_215_notification_preferences'::regclass,'core.p05_preference_identity'::regclass),
  ('core.ix_217_notifications'::regclass,'core.notification_recipient_history'::regclass),
  ('core.ix_138_quota_buckets'::regclass,'core.runtime_quota_bucket'::regclass),
  ('core.ix_76_reservations'::regclass,'core.schedule_reservations_person'::regclass)
 ) as candidate(narrow,retained) loop
  if not exists (
   select 1
   from pg_index n join pg_index r on r.indrelid=n.indrelid
   join pg_class ni on ni.oid=n.indexrelid join pg_class ri on ri.oid=r.indexrelid and ri.relam=ni.relam
   join pg_am am on am.oid=ni.relam and am.amname='btree'
   where n.indexrelid=pair.narrow and r.indexrelid=pair.retained
    and n.indisvalid and n.indisready and n.indislive and r.indisvalid and r.indisready and r.indislive
    and not (n.indisunique or n.indisreplident or n.indisclustered or n.indisexclusion)
    and not exists (select 1 from pg_constraint c where c.conindid=n.indexrelid)
    and n.indpred is null and r.indpred is null and n.indexprs is null
    and n.indnatts=n.indnkeyatts and n.indnkeyatts<r.indnkeyatts
    and not exists (
     select 1 from generate_series(0,n.indnkeyatts-1) k
     where (n.indkey[k],n.indclass[k],n.indcollation[k],n.indoption[k])
      is distinct from (r.indkey[k],r.indclass[k],r.indcollation[k],r.indoption[k])
    )
  ) then raise exception 'Missing complete B-tree prefix for % in %',pair.narrow,pair.retained; end if;
 end loop;
end $verify$;

drop index
 core.ix_242_event_registrations,
 core.ix_40_merge_approvals,
 core.ix_215_notification_preferences,
 core.ix_217_notifications,
 core.ix_138_quota_buckets,
 core.ix_76_reservations;

commit;
