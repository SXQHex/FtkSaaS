begin;

create index p07_lifecycle_events_operation_idx on private.p07_lifecycle_events (operation_id);
create index p07_account_events_account_idx on private.p07_account_events (account_id);
create index account_session_labels_account_idx on private.account_session_labels (account_id);
create index account_contact_projections_account_idx on private.account_contact_projections (account_id);
create index p07_lifecycle_previews_account_idx on private.p07_lifecycle_previews (account_id);

commit;
