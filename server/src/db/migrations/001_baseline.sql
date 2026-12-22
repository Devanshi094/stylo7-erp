-- Stylo7 IMS schema (PostgreSQL 17). Idempotent: safe to run repeatedly.

create table if not exists app_users (
  id serial primary key,
  username text unique not null,
  password_hash text not null,
  role text not null check (role in ('admin','store','sales','accounts')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists settings (
  key text primary key,
  value jsonb not null
);

create table if not exists units (
  unit text primary key,
  formal_name text,
  decimal_places int not null default 0
);

create table if not exists stock_groups (
  name text primary key,
  parent text
);

create table if not exists godowns (
  name text primary key
);

create table if not exists items (
  item_id text primary key,
  name text unique not null,
  stock_group text,
  category text,
  style text,
  size text,
  colour text,
  unit text not null,
  standard_cost numeric(14,2) not null default 0,
  selling_rate numeric(14,2) not null default 0,
  opening_qty numeric(14,3) not null default 0,
  hsn text,
  gst_rate numeric(5,2) not null default 0,
  reorder_level numeric(14,3) not null default 0,
  active boolean not null default true,
  tally_synced_at timestamptz
);
create index if not exists items_category_idx on items (category, style, size, colour);

create table if not exists ledger_groups (
  name text primary key,
  parent text
);

create table if not exists ledgers (
  ledger_id text primary key,
  name text unique not null,
  group_name text,
  role text,
  billwise boolean not null default false,
  credit_days int,
  email text,
  phone text,
  gstin text,
  state_code text,
  opening_balance numeric(16,2) not null default 0,
  tally_synced_at timestamptz
);
create index if not exists ledgers_role_idx on ledgers (role);

create table if not exists voucher_types (
  voucher_type text primary key,
  affects_inventory boolean not null,
  posting boolean not null
);

create table if not exists vouchers (
  voucher_id text primary key,
  voucher_type text not null,
  voucher_number text unique not null,
  date date not null,
  party_ledger_id text,
  party_name text,
  narration text,
  net_amount numeric(16,2) not null default 0,
  tax_amount numeric(16,2) not null default 0,
  total_amount numeric(16,2) not null default 0,
  posting boolean not null default true,
  source text not null default 'import',          -- import | ims
  status text not null default 'posted',          -- posted | cancelled
  place_of_supply text,
  ref_voucher_id text,                            -- original invoice for returns / source order
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists vouchers_type_date_idx on vouchers (voucher_type, date);
create index if not exists vouchers_party_idx on vouchers (party_ledger_id);

create table if not exists ledger_entries (
  id bigserial primary key,
  voucher_id text not null references vouchers(voucher_id) on delete cascade,
  ledger_id text,
  ledger_name text,
  signed_amount numeric(16,2) not null,           -- Tally convention: debit negative, credit positive
  debit numeric(16,2) not null default 0,
  credit numeric(16,2) not null default 0,
  source text
);
create index if not exists ledger_entries_voucher_idx on ledger_entries (voucher_id);
create index if not exists ledger_entries_ledger_idx on ledger_entries (ledger_id);

create table if not exists inventory_lines (
  id bigserial primary key,
  voucher_id text not null references vouchers(voucher_id) on delete cascade,
  item_id text not null references items(item_id),
  item_name text,
  godown text not null default 'Main Location',
  qty numeric(14,3) not null,
  unit text,
  rate numeric(14,2) not null default 0,
  line_amount numeric(16,2) not null default 0,
  stock_direction text not null check (stock_direction in ('IN','OUT','ORDER')),
  stock_change numeric(14,3) not null default 0,  -- + in, - out
  accounting_ledger text,
  order_due_date date,
  hsn text,
  gst_rate numeric(5,2) not null default 0,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0
);
create index if not exists inv_lines_voucher_idx on inventory_lines (voucher_id);
create index if not exists inv_lines_item_idx on inventory_lines (item_id);

create table if not exists bill_allocations (
  id bigserial primary key,
  voucher_id text not null references vouchers(voucher_id) on delete cascade,
  ledger_id text,
  bill_reference text not null,
  bill_type text not null,                        -- New Ref | Agst Ref
  signed_amount numeric(16,2) not null,
  due_date date
);
create index if not exists bill_alloc_ref_idx on bill_allocations (bill_reference);

create table if not exists bills (
  bill_reference text primary key,
  party_ledger_id text not null,
  party_name text,
  bill_kind text not null check (bill_kind in ('Receivable','Payable')),
  invoice_date date,
  due_date date,
  original_total numeric(16,2) not null,
  remaining numeric(16,2) not null,
  status text not null,                           -- Paid | Open | Overdue
  days_overdue int not null default 0
);
create index if not exists bills_party_idx on bills (party_ledger_id);

create table if not exists boms (
  finished_item_id text not null references items(item_id),
  component_item_id text not null references items(item_id),
  qty_per_piece numeric(12,4) not null,
  component_unit text,
  primary key (finished_item_id, component_item_id)
);

create table if not exists production_orders (
  id serial primary key,
  number text unique not null,
  finished_item_id text not null references items(item_id),
  qty numeric(14,3) not null,
  status text not null default 'planned' check (status in ('planned','completed','cancelled')),
  planned_date date,
  completed_date date,
  voucher_id text,
  notes text,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists number_sequences (
  voucher_type text primary key,
  prefix text not null,
  last_value bigint not null default 0
);

create table if not exists tally_outbox (
  id bigserial primary key,
  voucher_id text unique not null references vouchers(voucher_id) on delete cascade,
  remote_id text not null,
  voucher_type text not null,
  status text not null default 'pending' check (status in ('pending','sent','failed','dead')),
  attempts int not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists outbox_status_idx on tally_outbox (status, next_attempt_at);

create table if not exists tally_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null,                             -- pull | push | reconcile | ping
  ok boolean not null,
  message text
);

create table if not exists audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  username text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb
);

-- Stock ledger: every real stock movement (orders excluded, cancelled vouchers excluded)
create or replace view stock_ledger as
select l.id, l.voucher_id, v.voucher_type, v.voucher_number, v.date, l.item_id, l.item_name,
       l.godown, l.qty, l.unit, l.rate, l.line_amount, l.stock_direction, l.stock_change
from inventory_lines l
join vouchers v on v.voucher_id = l.voucher_id
where l.stock_direction in ('IN','OUT') and v.status <> 'cancelled';

create or replace view stock_on_hand as
select i.item_id, i.name, i.stock_group, i.category, i.style, i.size, i.colour, i.unit,
       i.standard_cost, i.selling_rate, i.reorder_level, i.hsn, i.gst_rate,
       i.opening_qty + coalesce(s.moved, 0) as closing_qty
from items i
left join (select item_id, sum(stock_change) as moved from stock_ledger group by item_id) s
  on s.item_id = i.item_id;

-- Security hardening (idempotent)
alter table app_users add column if not exists must_change_password boolean not null default false;
alter table app_users add column if not exists failed_attempts int not null default 0;
alter table app_users add column if not exists locked_until timestamptz;
alter table app_users add column if not exists token_version int not null default 0;
alter table app_users add column if not exists password_changed_at timestamptz;
