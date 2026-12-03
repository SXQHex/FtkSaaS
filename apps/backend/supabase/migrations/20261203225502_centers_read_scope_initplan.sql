begin;

-- Evaluate the request scope once and keep the authorization check row-dependent.
alter policy centers_read_api on core.centers
 using (
  private.centers_read_visible(
   org_id,
   id,
   nullif((select current_setting('ftk.centers_read_scope', true)), '')::jsonb
  )
 );

commit;
