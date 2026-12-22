import type pg from 'pg';
import { z } from 'zod';
import { HttpError, nextNumber, audit, getSetting, round2, round3, lockedStock } from './common.js';
import { splitTax, apparelRateForPrice, validateGstin } from '../gst/rules.js';
import { recomputeBills, billRefsOfVoucher } from './bills.js';

export const VOUCHER_KINDS = ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Order', 'Purchase Order'] as const;
export type VoucherKind = (typeof VOUCHER_KINDS)[number];

const kindInfo: Record<VoucherKind, { party: 'Customer' | 'Supplier'; direction: 'IN' | 'OUT' | 'ORDER'; salesSide: boolean; posting: boolean }> = {
  Sales: { party: 'Customer', direction: 'OUT', salesSide: true, posting: true },
  Purchase: { party: 'Supplier', direction: 'IN', salesSide: false, posting: true },
  'Credit Note': { party: 'Customer', direction: 'IN', salesSide: true, posting: true },
  'Debit Note': { party: 'Supplier', direction: 'OUT', salesSide: false, posting: true },
  'Sales Order': { party: 'Customer', direction: 'ORDER', salesSide: true, posting: false },
  'Purchase Order': { party: 'Supplier', direction: 'ORDER', salesSide: false, posting: false },
};

export const voucherInput = z.object({
  type: z.enum(VOUCHER_KINDS),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partyLedgerId: z.string().min(1),
  narration: z.string().max(500).optional(),
  refVoucherId: z.string().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  clientRequestId: z.string().min(8).max(80).optional(),   // idempotency key: the same key never creates a second document
  lines: z.array(z.object({
    itemId: z.string().min(1),
    qty: z.number().positive(),
    rate: z.number().min(0),
    gstRate: z.number().min(0).max(40).optional(),
  })).min(1).max(200),
});
export type VoucherInput = z.infer<typeof voucherInput>;

const PUSH_TYPES = new Set(['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Order', 'Purchase Order', 'Stock Journal', 'Material Out', 'Stock Adjustment']);
export const isPushType = (t: string) => PUSH_TYPES.has(t);

export async function enqueueOutbox(c: pg.PoolClient, voucherId: string, voucherType: string) {
  await c.query(`insert into tally_outbox(voucher_id, remote_id, voucher_type, action) values ($1,$1,$2,'create') on conflict (voucher_id, action) do nothing`, [voucherId, voucherType]);
}

function addDays(d: string, n: number): string {
  const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}

export async function createVoucher(c: pg.PoolClient, input: VoucherInput, username: string): Promise<{ voucherId: string; voucherNumber: string; net: number; tax: number; total: number }> {
  const kind = kindInfo[input.type];
  if (input.clientRequestId) {
    // serialise requests with the same key, then return the document the first one made
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [input.clientRequestId]);
    const ex = (await c.query(`select voucher_id, voucher_number, net_amount, tax_amount, total_amount from vouchers where client_request_id=$1`, [input.clientRequestId])).rows[0];
    if (ex) return { voucherId: ex.voucher_id, voucherNumber: ex.voucher_number, net: Number(ex.net_amount), tax: Number(ex.tax_amount), total: Number(ex.total_amount), duplicate: true } as any;
  }
  const company = await getSetting<{ stateCode: string }>(c, 'company');
  const cfg = await getSetting<any>(c, 'tally');
  const companyState = company.stateCode || '27';

  const pr = await c.query(`select * from ledgers where ledger_id=$1`, [input.partyLedgerId]);
  const party = pr.rows[0];
  if (!party) throw new HttpError(404, 'Party not found');
  if (party.role !== kind.party) throw new HttpError(400, `${input.type} needs a ${kind.party}, got ${party.role}`);
  let partyState: string = party.state_code || companyState;
  if (party.gstin) {
    const g = validateGstin(party.gstin);
    if (g.valid && g.stateCode) partyState = g.stateCode;
  }

  const ids = input.lines.map((l) => l.itemId);
  const ir = await c.query(`select * from items where item_id = any($1) and active`, [ids]);
  const items = new Map(ir.rows.map((r) => [r.item_id, r]));
  for (const l of input.lines) if (!items.has(l.itemId)) throw new HttpError(404, `Item ${l.itemId} not found or inactive`);

  // stock availability (serialised per item via row locks)
  if (kind.direction === 'OUT') {
    const stock = await lockedStock(c, ids);
    const need = new Map<string, number>();
    for (const l of input.lines) need.set(l.itemId, (need.get(l.itemId) ?? 0) + l.qty);
    for (const [id, q] of need) {
      const have = stock.get(id)?.qty ?? 0;
      if (q > have + 1e-9) throw new HttpError(409, `Insufficient stock for ${items.get(id).name}: need ${q}, have ${have}`, { itemId: id, need: q, have });
    }
  }

  // returns must not exceed what was invoiced and not already returned
  if ((input.type === 'Credit Note' || input.type === 'Debit Note') && input.refVoucherId) {
    const origType = input.type === 'Credit Note' ? 'Sales' : 'Purchase';
    const o = await c.query(`select voucher_type, party_ledger_id from vouchers where voucher_id=$1 and status='posted'`, [input.refVoucherId]);
    if (!o.rows[0] || o.rows[0].voucher_type !== origType) throw new HttpError(400, `Reference must be a posted ${origType} invoice`);
    if (o.rows[0].party_ledger_id !== input.partyLedgerId) throw new HttpError(400, 'Reference invoice belongs to a different party');
    const lim = await c.query(`select l.item_id, sum(l.qty) q from inventory_lines l where l.voucher_id=$1 group by 1`, [input.refVoucherId]);
    const ret = await c.query(`select l.item_id, sum(l.qty) q from inventory_lines l join vouchers v on v.voucher_id=l.voucher_id
       where v.ref_voucher_id=$1 and v.voucher_type=$2 and v.status='posted' group by 1`, [input.refVoucherId, input.type]);
    const lm = new Map(lim.rows.map((r) => [r.item_id, Number(r.q)])); const rm = new Map(ret.rows.map((r) => [r.item_id, Number(r.q)]));
    for (const l of input.lines) {
      const room = (lm.get(l.itemId) ?? 0) - (rm.get(l.itemId) ?? 0);
      if (l.qty > room + 1e-9) throw new HttpError(409, `Return qty for ${items.get(l.itemId).name} exceeds invoiced balance (${room})`);
    }
  } else if ((input.type === 'Credit Note' || input.type === 'Debit Note') && !input.refVoucherId) {
    // allowed (on-account), but no bill adjustment
  }

  const supplierState = kind.salesSide ? companyState : partyState;
  const pos = kind.salesSide ? partyState : companyState;
  const number = await nextNumber(c, input.type);
  const voucherId = number;

  let net = 0, tax = 0;
  const lineRows: any[] = [];
  const direction = kind.direction;
  for (const l of input.lines) {
    const it = items.get(l.itemId);
    const taxable = round2(l.qty * l.rate);
    let rate = l.gstRate;
    if (rate === undefined) rate = (it.category === 'Lower' || it.category === 'Capri' || it.category === 'Shorts') && kind.salesSide ? apparelRateForPrice(l.rate) : Number(it.gst_rate);
    const lt = round2((taxable * rate) / 100);
    const sp = splitTax(lt, supplierState, pos);
    net += taxable; tax += lt;
    lineRows.push({ it, l, taxable, rate, lt, sp });
  }
  net = round2(net); tax = round2(tax);
  const total = round2(net + tax);

  await c.query(`insert into vouchers(voucher_id, voucher_type, voucher_number, date, party_ledger_id, party_name, narration, net_amount, tax_amount, total_amount, posting, source, place_of_supply, ref_voucher_id, created_by, client_request_id)
    values ($1,$2,$1,$3,$4,$5,$6,$7,$8,$9,$10,'ims',$11,$12,$13,$14)`,
    [voucherId, input.type, input.date, party.ledger_id, party.name, input.narration ?? null, net, tax, total, kind.posting, pos, input.refVoucherId ?? null, username, input.clientRequestId ?? null]);

  const ledgerFor = { Sales: cfg.salesLedger, Purchase: cfg.purchaseLedger, 'Credit Note': cfg.salesReturnLedger, 'Debit Note': cfg.purchaseReturnLedger } as Record<string, string>;
  for (const { it, l, taxable, rate, sp } of lineRows) {
    const qtySigned = direction === 'IN' ? l.qty : direction === 'OUT' ? -l.qty : 0;
    await c.query(`insert into inventory_lines(voucher_id,item_id,item_name,godown,qty,unit,rate,line_amount,stock_direction,stock_change,accounting_ledger,order_due_date,hsn,gst_rate,cgst,sgst,igst)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [voucherId, it.item_id, it.name, cfg.godown ?? 'Main Location', l.qty, it.unit, l.rate, taxable, direction, qtySigned, ledgerFor[input.type] ?? null, input.type.endsWith('Order') ? input.dueDate ?? null : null, it.hsn, rate, sp.cgst, sp.sgst, sp.igst]);
  }

  if (kind.posting) {
    // Tally convention: debit negative, credit positive
    const side = (input.type === 'Sales' || input.type === 'Debit Note') ? 'sale-like' : 'purchase-like';
    const partyCredit = input.type === 'Purchase' || input.type === 'Credit Note';
    const ent: [string | null, string, number, string][] = [];
    ent.push([party.ledger_id, party.name, partyCredit ? total : -total, 'Ledger']);
    const accLedger = ledgerFor[input.type];
    const accSigned = partyCredit ? -net : net;                       // opposite side of the party
    const lr = await c.query(`select ledger_id from ledgers where name=$1`, [accLedger]);
    ent.push([lr.rows[0]?.ledger_id ?? null, accLedger, accSigned, 'Inventory Allocation']);
    if (tax > 0) {
      const taxName = input.type === 'Sales' || input.type === 'Credit Note' ? cfg.outputTaxLedger : cfg.inputTaxLedger;
      const tr = await c.query(`select ledger_id from ledgers where name=$1`, [taxName]);
      ent.push([tr.rows[0]?.ledger_id ?? null, taxName, accSigned > 0 ? tax : -tax, 'Ledger']);
    }
    void side;
    const sum = ent.reduce((s, e) => s + e[2], 0);
    if (Math.abs(sum) > 0.005) throw new HttpError(500, 'Internal: unbalanced voucher');
    for (const [lid, lname, signed, src] of ent) {
      await c.query(`insert into ledger_entries(voucher_id,ledger_id,ledger_name,signed_amount,debit,credit,source) values ($1,$2,$3,$4,$5,$6,$7)`,
        [voucherId, lid, lname, signed, signed < 0 ? -signed : 0, signed > 0 ? signed : 0, src]);
    }

    // bill-wise handling
    const creditDays = party.credit_days ?? 0;
    const due = input.dueDate ?? addDays(input.date, creditDays);
    if (input.type === 'Sales' || input.type === 'Purchase') {
      await c.query(`insert into bill_allocations(voucher_id,ledger_id,bill_reference,bill_type,signed_amount,due_date) values ($1,$2,$1,'New Ref',$3,$4)`,
        [voucherId, party.ledger_id, partyCredit ? total : -total, due]);
      await c.query(`insert into bills(bill_reference,party_ledger_id,party_name,bill_kind,invoice_date,due_date,original_total,remaining,status,days_overdue)
        values ($1,$2,$3,$4,$5,$6,$7,$7,'Open',0)`, [voucherId, party.ledger_id, party.name, input.type === 'Sales' ? 'Receivable' : 'Payable', input.date, due, total]);
    } else if (input.refVoucherId) {
      const b = await c.query(`select 1 from bills where bill_reference=$1`, [input.refVoucherId]);
      if (b.rows[0]) {
        await c.query(`insert into bill_allocations(voucher_id,ledger_id,bill_reference,bill_type,signed_amount) values ($1,$2,$3,'Agst Ref',$4)`,
          [voucherId, party.ledger_id, input.refVoucherId, partyCredit ? total : -total]);
        await recomputeBills(c, [input.refVoucherId]);
      }
    }
  }

  if (isPushType(input.type)) await enqueueOutbox(c, voucherId, input.type);
  await audit(c, username, 'create', 'voucher', voucherId, { type: input.type, total });
  return { voucherId, voucherNumber: number, net, tax, total };
}

/** Reverse a posted voucher's effects: status -> cancelled (the database trigger adds the stock REVERSAL movements), bills recomputed. */
export async function reverseVoucherEffects(c: pg.PoolClient, voucherId: string, by: string, reason: string) {
  const refs = await billRefsOfVoucher(c, voucherId);
  await c.query(`update vouchers set status='cancelled', cancelled_at=now(), cancelled_by=$2, cancel_reason=$3 where voucher_id=$1 and status='posted'`, [voucherId, by, reason]);
  await recomputeBills(c, refs);
}

/**
 * Cancel a document made in the IMS.
 *  - not yet sent to Tally: the pending "create" is withdrawn (kept in the outbox as 'cancelled' for the record)
 *  - already in Tally: a "delete" is queued so Tally removes it too, and the IMS reverses it straight away
 * Stock history keeps BOTH the original movement and its reversal. Documents that came from Tally can only be changed in Tally.
 */
export async function cancelVoucher(c: pg.PoolClient, voucherId: string, username: string, reason?: string) {
  const v = (await c.query(`select * from vouchers where voucher_id=$1 for update`, [voucherId])).rows[0];
  if (!v) throw new HttpError(404, 'Voucher not found');
  if (v.source !== 'ims') throw new HttpError(409, 'Documents that came from Tally can only be changed or deleted in Tally');
  if (v.status === 'cancelled') throw new HttpError(409, 'Already cancelled');
  const ob = (await c.query(`select * from tally_outbox where voucher_id=$1 and action='create' for update`, [voucherId])).rows[0];
  if (ob?.status === 'sending') throw new HttpError(409, 'This document is being sent to Tally right now. Wait a minute and try again.');
  const why = (reason ?? '').trim() || 'Cancelled by user';
  await reverseVoucherEffects(c, voucherId, username, why);
  if (ob) {
    if (ob.status === 'sent') {
      await c.query(`insert into tally_outbox(voucher_id, remote_id, voucher_type, action, tally_guid, tally_number) values ($1,$1,$2,'delete',$3,$4) on conflict (voucher_id, action) do update set status='pending', attempts=0, last_error=null, next_attempt_at=now()`,
        [voucherId, v.voucher_type, ob.tally_guid, ob.tally_number]);
    } else {
      await c.query(`update tally_outbox set status='cancelled', last_error=null where id=$1`, [ob.id]);
    }
  }
  await audit(c, username, 'cancel', 'voucher', voucherId, { reason: why, wasSentToTally: ob?.status === 'sent' });
}

export { round3 };
