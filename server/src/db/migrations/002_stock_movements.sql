-- 002: append-only stock movement ledger.
-- Every change of stock is a row here, written by database triggers so no code path (IMS screen, Tally import, script) can skip it.
-- Rows are never updated or deleted: a cancelled voucher adds REVERSAL rows that cancel the originals out.

alter table vouchers add column if not exists cancelled_at timestamptz;
alter table vouchers add column if not exists cancelled_by text;
alter table vouchers add column if not exists cancel_reason text;

create table if not exists stock_movements (
  id bigserial primary key,
  item_id text not null references items(item_id),
  godown text not null default 'Main Location',
  moved_at date not null,                                -- business date of the movement
  qty_change numeric(14,3) not null check (qty_change <> 0),   -- + in, - out
  movement_type text not null,                           -- OPENING SALE PURCHASE SALES_RETURN PURCHASE_RETURN JOB_WORK_ISSUE STOCK_JOURNAL_IN/OUT ADJUSTMENT_IN/OUT REVERSAL
  voucher_id text references vouchers(voucher_id),
  inventory_line_id bigint,
  reverses_id bigint references stock_movements(id),     -- set on REVERSAL rows: the movement being cancelled
  rate numeric(14,2),
  value numeric(16,2),
  reason text,
  source text not null default 'ims',                    -- ims | tally | import
  created_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists stock_movements_one_reversal on stock_movements (reverses_id) where reverses_id is not null;
create index if not exists stock_movements_item_idx on stock_movements (item_id, moved_at, id);
create index if not exists stock_movements_voucher_idx on stock_movements (voucher_id);
create index if not exists stock_movements_date_idx on stock_movements (moved_at);

create or replace function sm_type(vtype text, qty numeric) returns text language sql immutable as $$
  select case vtype
    when 'Sales' then 'SALE'
    when 'Purchase' then 'PURCHASE'
    when 'Credit Note' then 'SALES_RETURN'
    when 'Debit Note' then 'PURCHASE_RETURN'
    when 'Material Out' then 'JOB_WORK_ISSUE'
    when 'Stock Journal' then case when qty > 0 then 'STOCK_JOURNAL_IN' else 'STOCK_JOURNAL_OUT' end
    when 'Stock Adjustment' then case when qty > 0 then 'ADJUSTMENT_IN' else 'ADJUSTMENT_OUT' end
    else upper(replace(vtype, ' ', '_')) end
$$;

-- ---------------------------------------------------------------- backfill existing data (before triggers exist, so nothing is doubled)
insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, reason, source)
select item_id, 'Main Location',
       coalesce((select (value->>'booksStart')::date from settings where key = 'company'), date '2025-04-01'),
       opening_qty, 'OPENING', 'Opening balance', 'import'
from items where opening_qty <> 0;

insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, voucher_id, inventory_line_id, rate, value, source, created_by, created_at)
select l.item_id, l.godown, v.date, l.stock_change, sm_type(v.voucher_type, l.stock_change), l.voucher_id, l.id, l.rate, l.line_amount, v.source, v.created_by, v.created_at
from inventory_lines l join vouchers v on v.voucher_id = l.voucher_id
where l.stock_direction in ('IN', 'OUT') and l.stock_change <> 0
order by v.date, l.id;

-- vouchers that were already cancelled: keep the original movement and add its reversal, so history shows both and the net is zero
insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, voucher_id, inventory_line_id, reverses_id, rate, value, reason, source, created_by)
select m.item_id, m.godown, m.moved_at, -m.qty_change, 'REVERSAL', m.voucher_id, m.inventory_line_id, m.id, m.rate, m.value, 'Voucher cancelled', m.source, v.cancelled_by
from stock_movements m join vouchers v on v.voucher_id = m.voucher_id
where v.status = 'cancelled' and m.reverses_id is null;

-- ---------------------------------------------------------------- triggers
create or replace function trg_line_to_movement() returns trigger language plpgsql as $$
declare v record;
begin
  if new.stock_direction in ('IN', 'OUT') and new.stock_change <> 0 then
    select voucher_type, date, status, source, created_by into v from vouchers where voucher_id = new.voucher_id;
    if v.status = 'posted' then
      insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, voucher_id, inventory_line_id, rate, value, source, created_by)
      values (new.item_id, new.godown, v.date, new.stock_change, sm_type(v.voucher_type, new.stock_change), new.voucher_id, new.id, new.rate, new.line_amount, v.source, v.created_by);
    end if;
  end if;
  return new;
end $$;

create or replace function trg_voucher_cancel() returns trigger language plpgsql as $$
begin
  if old.status = 'posted' and new.status = 'cancelled' then
    insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, voucher_id, inventory_line_id, reverses_id, rate, value, reason, source, created_by)
    select m.item_id, m.godown, m.moved_at, -m.qty_change, 'REVERSAL', m.voucher_id, m.inventory_line_id, m.id, m.rate, m.value,
           'Voucher cancelled' || coalesce(': ' || new.cancel_reason, ''), m.source, coalesce(new.cancelled_by, m.created_by)
    from stock_movements m
    where m.voucher_id = new.voucher_id and m.reverses_id is null
      and not exists (select 1 from stock_movements r where r.reverses_id = m.id);
  end if;
  return new;
end $$;

create or replace function trg_item_opening() returns trigger language plpgsql as $$
declare d date; diff numeric;
begin
  d := coalesce((select (value->>'booksStart')::date from settings where key = 'company'), current_date);
  if tg_op = 'INSERT' then diff := new.opening_qty; else diff := new.opening_qty - old.opening_qty; end if;
  if diff <> 0 then
    insert into stock_movements (item_id, godown, moved_at, qty_change, movement_type, reason, source)
    values (new.item_id, 'Main Location', d, diff,
            case when tg_op = 'INSERT' then 'OPENING' when diff > 0 then 'ADJUSTMENT_IN' else 'ADJUSTMENT_OUT' end,
            case when tg_op = 'INSERT' then 'Opening balance' else 'Opening quantity corrected' end, 'ims');
  end if;
  return new;
end $$;

create or replace function trg_movement_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'stock_movements is append-only: % is not allowed (add a reversing movement instead)', tg_op using errcode = 'P0001';
end $$;

create or replace function trg_line_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'inventory_lines rows cannot be deleted (cancel the voucher instead)' using errcode = 'P0001';
  end if;
  if new.qty is distinct from old.qty or new.stock_change is distinct from old.stock_change or new.item_id is distinct from old.item_id
     or new.stock_direction is distinct from old.stock_direction or new.voucher_id is distinct from old.voucher_id then
    raise exception 'inventory_lines quantities cannot be edited (cancel the voucher and create a new one)' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists inventory_lines_movement on inventory_lines;
create trigger inventory_lines_movement after insert on inventory_lines for each row execute function trg_line_to_movement();
drop trigger if exists vouchers_cancel_movement on vouchers;
create trigger vouchers_cancel_movement after update of status on vouchers for each row execute function trg_voucher_cancel();
drop trigger if exists items_opening_ins on items;
create trigger items_opening_ins after insert on items for each row execute function trg_item_opening();
drop trigger if exists items_opening_upd on items;
create trigger items_opening_upd after update of opening_qty on items for each row when (old.opening_qty is distinct from new.opening_qty) execute function trg_item_opening();
drop trigger if exists stock_movements_no_change on stock_movements;
create trigger stock_movements_no_change before update or delete on stock_movements for each row execute function trg_movement_immutable();
drop trigger if exists inventory_lines_no_edit on inventory_lines;
create trigger inventory_lines_no_edit before update or delete on inventory_lines for each row execute function trg_line_immutable();

-- ---------------------------------------------------------------- views (replace the old ones; same column names for compatibility)
drop view if exists stock_on_hand;
drop view if exists stock_ledger;
drop view if exists stock_history;

create view stock_history as
select m.id, m.item_id, i.name as item_name, i.unit, m.godown, m.moved_at, m.qty_change, m.movement_type,
       m.voucher_id, v.voucher_number, v.voucher_type, v.party_name, v.narration,
       m.reverses_id, exists (select 1 from stock_movements r where r.reverses_id = m.id) as reversed,
       m.rate, m.value, m.reason, m.source, m.created_by, m.created_at,
       sum(m.qty_change) over (partition by m.item_id order by m.moved_at, m.id) as balance_after
from stock_movements m
join items i on i.item_id = m.item_id
left join vouchers v on v.voucher_id = m.voucher_id;

create view stock_ledger as
select id, voucher_id, voucher_type, voucher_number, moved_at as date, item_id, item_name, godown, abs(qty_change) as qty, unit, rate,
       value as line_amount, case when qty_change > 0 then 'IN' else 'OUT' end as stock_direction, qty_change as stock_change,
       movement_type, reversed, reverses_id, balance_after
from stock_history;

create view stock_on_hand as
select i.item_id, i.name, i.stock_group, i.category, i.style, i.size, i.colour, i.unit,
       i.standard_cost, i.selling_rate, i.reorder_level, i.hsn, i.gst_rate,
       coalesce(s.moved, 0) as closing_qty
from items i
left join (select item_id, sum(qty_change) as moved from stock_movements group by item_id) s on s.item_id = i.item_id;
