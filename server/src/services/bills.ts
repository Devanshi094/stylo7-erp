import type pg from 'pg';

/**
 * Bill balances are DERIVED, never nudged: original = sum of live "New Ref" allocations, settled = sum of live "Agst Ref" allocations
 * (live = the voucher is posted, not cancelled). Calling this after any document is created, cancelled or replaced keeps every bill exact.
 */
export async function recomputeBills(c: { query: pg.Pool['query'] }, refs: string[]) {
  for (const ref of [...new Set(refs.filter(Boolean))]) {
    const a = (await c.query(
      `select coalesce(sum(abs(a.signed_amount)) filter (where a.bill_type='New Ref'),0)::numeric orig,
              coalesce(sum(abs(a.signed_amount)) filter (where a.bill_type='Agst Ref'),0)::numeric settled
         from bill_allocations a join vouchers v on v.voucher_id = a.voucher_id
        where a.bill_reference = $1 and v.status = 'posted'`, [ref])).rows[0];
    const orig = Number(a.orig), settled = Number(a.settled);
    if (orig <= 0.005) { await c.query(`delete from bills where bill_reference = $1`, [ref]); continue; }
    const remaining = Math.max(Math.round((orig - settled) * 100) / 100, 0);
    await c.query(
      `update bills set original_total = $2, remaining = $3,
              status = case when $3 <= 0.005 then 'Paid' when status = 'Paid' then 'Open' else status end
        where bill_reference = $1`, [ref, orig, remaining]);
  }
}

export async function billRefsOfVoucher(c: { query: pg.Pool['query'] }, voucherId: string): Promise<string[]> {
  return (await c.query(`select distinct bill_reference from bill_allocations where voucher_id = $1`, [voucherId])).rows.map((r) => r.bill_reference as string);
}
