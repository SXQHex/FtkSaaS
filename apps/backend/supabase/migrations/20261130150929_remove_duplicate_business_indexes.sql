begin;

-- Keep the unique index serving each lookup. Check the live catalogs before
-- dropping the non-unique copy, including optional replication/CLUSTER uses.
do $verify$
declare
 pair record;
begin
 for pair in select * from (values
  ('core.ix_132_credit_deficits'::regclass, 'core.credit_deficits_org_id_reservation_id_key'::regclass),
  ('core.ix_117_entitlement_accounts'::regclass, 'core.entitlement_accounts_org_id_sale_id_key'::regclass),
  ('core.ix_38_merge_requests'::regclass, 'core.p07_merge_preview'::regclass),
  ('core.ix_206_trial_usages'::regclass, 'core.p04_trial_usage'::regclass)
 ) as pairs(redundant, retained)
 loop
  if not exists (
   select 1 from pg_index old_idx
   join pg_index kept_idx on kept_idx.indexrelid = pair.retained
   join pg_class old_class on old_class.oid = old_idx.indexrelid
   join pg_class kept_class on kept_class.oid = kept_idx.indexrelid
   where old_idx.indexrelid = pair.redundant
    and kept_idx.indisunique and kept_idx.indisvalid and kept_idx.indisready and kept_idx.indislive
    and not (old_idx.indisunique or old_idx.indisreplident or old_idx.indisclustered or old_idx.indisexclusion)
    and not exists (select 1 from pg_constraint where conindid = old_idx.indexrelid)
    and old_idx.indpred is null and kept_idx.indpred is null
    and old_idx.indexprs is null and kept_idx.indexprs is null
    and (old_idx.indrelid,old_class.relam,old_idx.indkey,old_idx.indnkeyatts,old_idx.indclass,old_idx.indcollation,old_idx.indoption)
      = (kept_idx.indrelid,kept_class.relam,kept_idx.indkey,kept_idx.indnkeyatts,kept_idx.indclass,kept_idx.indcollation,kept_idx.indoption)
  ) then
   raise exception 'Index % has no interchangeable unique index % or has a protected use',pair.redundant,pair.retained;
  end if;
 end loop;
end
$verify$;

drop index core.ix_132_credit_deficits, core.ix_117_entitlement_accounts,
           core.ix_38_merge_requests, core.ix_206_trial_usages;

commit;
