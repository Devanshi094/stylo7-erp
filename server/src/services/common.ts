import type pg from 'pg';

export class HttpError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) { super(message); }
}

export async function nextNumber(c: pg.PoolClient, type: string): Promise<string> {
  const r = await c.query(`update number_sequences set last_value = last_value + 1 where voucher_type=$1 returning prefix, last_value`, [type]);
  if (!r.rows[0]) throw new HttpError(400, `No numbering for ${type}`);
  return `${r.rows[0].prefix}-${String(r.rows[0].last_value).padStart(6, '0')}`;
}

export async function audit(c: { query: pg.Pool['query'] }, username: string | undefined, action: string, entity?: string, entityId?: string, detail?: unknown) {
  await c.query(`insert into audit_log(username, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5)`, [username ?? null, action, entity ?? null, entityId ?? null, detail ? JSON.stringify(detail) : null]);
}

export async function getSetting<T = any>(c: { query: pg.Pool['query'] }, key: string): Promise<T> {
  const r = await c.query(`select value from settings where key=$1`, [key]);
  return (r.rows[0]?.value ?? {}) as T;
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Lock the given items (stable order, avoids deadlocks) and return current closing qty. */
export async function lockedStock(c: pg.PoolClient, itemIds: string[]): Promise<Map<string, { name: string; qty: number; unit: string }>> {
  const ids = [...new Set(itemIds)].sort();
  await c.query(`select item_id from items where item_id = any($1) order by item_id for update`, [ids]);
  const r = await c.query(`select item_id, name, unit, closing_qty from stock_on_hand where item_id = any($1)`, [ids]);
  return new Map(r.rows.map((x) => [x.item_id, { name: x.name, qty: Number(x.closing_qty), unit: x.unit }]));
}
