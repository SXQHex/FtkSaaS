begin;

create index invitations_token_hash_idx on core.invitations (token_hash);
create index invitation_deliveries_job_idx on private.invitation_deliveries (job_id);

commit;
