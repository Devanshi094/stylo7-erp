-- 003: duplicate-proof, two-way Tally sync.

-- Link every voucher to its Tally counterpart (GUID is Tally's permanent id) and remember what it looked like when last seen,
-- so edits and deletions made inside Tally can be detected and mirrored instead of silently drifting.
alter table vouchers add column if not exists tally_guid text;
alter table vouchers add column if not exists tally_fingerprint text;
alter table vouchers add column if not exists tally_number text;           -- Tally's own (auto) voucher number
alter table vouchers add column if not exists client_request_id text;      -- idempotency key from the screen: a double click cannot create two documents
alter table vouchers add column if not exists supersedes_voucher_id text;  -- set when a Tally edit replaced an older version
create unique index if not exists vouchers_tally_guid_uq on vouchers (tally_guid) where tally_guid is not null;
create unique index if not exists vouchers_client_req_uq on vouchers (client_request_id) where client_request_id is not null;

-- Outbox: one row per (voucher, action). New write-ahead state 'sending' is recorded BEFORE anything is sent, so a crash
-- between "Tally accepted it" and "we noted it" is always followed by an existence check, never a blind re-send.
alter table tally_outbox add column if not exists action text not null default 'create';
alter table tally_outbox add column if not exists tally_guid text;
alter table tally_outbox add column if not exists tally_number text;
alter table tally_outbox add column if not exists last_attempt_at timestamptz;
alter table tally_outbox drop constraint if exists tally_outbox_voucher_id_key;
alter table tally_outbox drop constraint if exists tally_outbox_status_check;
alter table tally_outbox add constraint tally_outbox_status_check check (status in ('pending','sending','sent','failed','dead','cancelled'));
alter table tally_outbox drop constraint if exists tally_outbox_action_check;
alter table tally_outbox add constraint tally_outbox_action_check check (action in ('create','delete'));
create unique index if not exists tally_outbox_voucher_action_uq on tally_outbox (voucher_id, action);

-- Master data edited in the IMS that Tally has not seen yet
alter table items add column if not exists tally_dirty boolean not null default false;
alter table ledgers add column if not exists tally_dirty boolean not null default false;

-- What sync did to documents it did not create itself (edits and deletions mirrored from Tally)
create table if not exists sync_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null,                   -- edited-in-tally | deleted-in-tally | bound | skipped
  voucher_id text,
  detail jsonb
);
create index if not exists sync_events_at_idx on sync_events (at desc);
