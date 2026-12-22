import { createStockAdjustment } from '../services/production.js';
import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { guard, guardPending } from '../auth.js';
import { DUMMY_HASH, LOCK_MINUTES, MAX_FAILED, hashPassword, passwordProblem } from '../security.js';
import { config } from '../config.js';
import { HttpError, audit } from '../services/common.js';
import { validateGstin, STATE_CODES } from '../gst/rules.js';
import { createVoucher, cancelVoucher, voucherInput, VOUCHER_KINDS } from '../services/vouchers.js';

const page = (q: any) => { const p = Math.max(1, Number(q.page ?? 1)); const ps = Math.min(500, Math.max(1, Number(q.pageSize ?? 50))); return { p, ps, off: (p - 1) * ps }; };

export async function coreRoutes(app: FastifyInstance) {
  // ---------- auth ----------
  app.post('/api/auth/login', { config: { rateLimit: { max: config.loginRateLimit, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = z.object({ username: z.string().max(100), password: z.string().max(200) }).parse(req.body);
    const u = (await pool.query(`select * from app_users where username=$1`, [b.username])).rows[0];
    const locked = !!u?.locked_until && new Date(u.locked_until) > new Date();
    // always run one bcrypt comparison so timing does not reveal whether the user exists or is locked
    const passOk = bcrypt.compareSync(b.password, u?.password_hash ?? DUMMY_HASH);
    if (!u || !u.active || locked || !passOk) {
      if (u && !locked) {
        const r = await pool.query(`update app_users set
            locked_until = case when failed_attempts + 1 >= $2 then now() + ($3 || ' minutes')::interval else locked_until end,
            failed_attempts = case when failed_attempts + 1 >= $2 then 0 else failed_attempts + 1 end where id=$1 returning locked_until`, [u.id, MAX_FAILED, String(LOCK_MINUTES)]);
        await audit(pool, b.username, 'login-failed', 'user', String(u.id), { locked: !!r.rows[0]?.locked_until && new Date(r.rows[0].locked_until) > new Date() });
      } else await audit(pool, b.username, locked ? 'login-while-locked' : 'login-failed', 'user', undefined, { unknown: !u });
      return reply.code(401).send({ error: 'Invalid username or password, or the account is temporarily locked' });
    }
    await pool.query(`update app_users set failed_attempts=0, locked_until=null where id=$1`, [u.id]);
    const token = app.jwt.sign({ sub: u.id, username: u.username, role: u.role, tv: u.token_version }, { expiresIn: '8h' });
    await audit(pool, u.username, 'login');
    return { token, user: { username: u.username, role: u.role, mustChangePassword: u.must_change_password } };
  });
  app.get('/api/auth/me', { preHandler: guardPending() }, async (req) => {
    const u = (await pool.query(`select must_change_password from app_users where id=$1`, [req.user.sub])).rows[0];
    return { username: req.user.username, role: req.user.role, mustChangePassword: u.must_change_password };
  });
  app.post('/api/auth/change-password', { preHandler: guardPending(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = z.object({ currentPassword: z.string().max(200), newPassword: z.string().max(200) }).parse(req.body);
    const u = (await pool.query(`select * from app_users where id=$1`, [req.user.sub])).rows[0];
    if (!bcrypt.compareSync(b.currentPassword, u.password_hash)) return reply.code(400).send({ error: 'Current password is incorrect' });
    const prob = passwordProblem(b.newPassword, u.username);
    if (prob) return reply.code(400).send({ error: prob });
    if (b.newPassword === b.currentPassword) return reply.code(400).send({ error: 'New password must be different from the current one' });
    const r = await pool.query(`update app_users set password_hash=$2, must_change_password=false, token_version=token_version+1, password_changed_at=now(), failed_attempts=0, locked_until=null where id=$1 returning token_version`, [u.id, hashPassword(b.newPassword)]);
    await audit(pool, u.username, 'password-changed', 'user', String(u.id));
    // other sessions die (token_version changed); hand this one a fresh token
    const token = app.jwt.sign({ sub: u.id, username: u.username, role: u.role, tv: r.rows[0].token_version }, { expiresIn: '8h' });
    return { token, user: { username: u.username, role: u.role, mustChangePassword: false } };
  });

  // ---------- meta ----------
  app.get('/api/meta', { preHandler: guard() }, async () => {
    const q = async (s: string) => (await pool.query(s)).rows.map((r) => Object.values(r)[0]);
    return {
      categories: await q(`select distinct category from items where category is not null order by 1`),
      styles: await q(`select distinct style from items where style is not null order by 1`),
      sizes: await q(`select distinct size from items where size is not null order by 1`),
      colours: await q(`select distinct colour from items where colour is not null order by 1`),
      groups: await q(`select name from stock_groups order by 1`),
      units: await q(`select unit from units order by 1`),
      states: STATE_CODES,
      company: (await pool.query(`select value from settings where key='company'`)).rows[0]?.value,
      asOf: (await pool.query(`select max(date) d from vouchers`)).rows[0]?.d,
    };
  });

  // ---------- items ----------
  app.get('/api/items', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const { p, ps, off } = page(q);
    const w: string[] = ['true']; const a: unknown[] = [];
    const add = (cond: string, v: unknown) => { a.push(v); w.push(cond.replaceAll('$$', '$' + a.length)); };
    if (q.q) add(`(name ilike $$ or item_id ilike $$)`, `%${q.q}%`);
    for (const k of ['category', 'style', 'size', 'colour']) if (q[k]) add(`${k} = $$`, q[k]);
    if (q.group) add(`stock_group = $$`, q.group);
    if (q.low === '1') w.push(`closing_qty <= reorder_level and reorder_level > 0`);
    const where = w.join(' and ');
    const total = (await pool.query(`select count(*)::int n from stock_on_hand where ${where}`, a)).rows[0].n;
    const rows = (await pool.query(`select *, round(closing_qty*standard_cost,2) as stock_value, (closing_qty <= reorder_level and reorder_level > 0) as low
       from stock_on_hand where ${where} order by item_id limit ${ps} offset ${off}`, a)).rows;
    return { total, page: p, pageSize: ps, rows };
  });
  app.get('/api/items/:id', { preHandler: guard() }, async (req) => {
    const id = (req.params as any).id;
    const it = (await pool.query(`select * from stock_on_hand where item_id=$1`, [id])).rows[0];
    if (!it) throw new HttpError(404, 'Item not found');
    return it;
  });
  const itemBody = z.object({
    name: z.string().min(1), stockGroup: z.string().optional(), category: z.string().optional(), style: z.string().optional(), size: z.string().optional(), colour: z.string().optional(),
    unit: z.string().min(1), standardCost: z.number().min(0).default(0), sellingRate: z.number().min(0).default(0), openingQty: z.number().min(0).default(0),
    hsn: z.string().regex(/^\d{4,8}$/).optional(), gstRate: z.number().min(0).max(40).default(5), reorderLevel: z.number().min(0).default(0),
  });
  app.post('/api/items', { preHandler: guard('store') }, async (req, reply) => {
    const b = itemBody.parse(req.body);
    const id = await tx(async (c) => {
      await c.query(`select pg_advisory_xact_lock(7001)`);
      const m = (await c.query(`select coalesce(max(substring(item_id from 4)::int),0)+1 n from items where item_id ~ '^DM-[0-9]+$'`)).rows[0].n;
      const item_id = `DM-${String(m).padStart(4, '0')}`;
      await c.query(`insert into items(item_id,name,stock_group,category,style,size,colour,unit,standard_cost,selling_rate,opening_qty,hsn,gst_rate,reorder_level)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [item_id, b.name, b.stockGroup, b.category, b.style, b.size, b.colour, b.unit, b.standardCost, b.sellingRate, 0, b.hsn, b.gstRate, b.reorderLevel]);
      await audit(c, req.user.username, 'create', 'item', item_id);
      // starting stock is a real, dated, reasoned movement (and goes to Tally like any other adjustment), never a silent number on the item
      if (b.openingQty > 0) await createStockAdjustment(c, { itemId: item_id, direction: 'IN', qty: b.openingQty, reason: 'Other', note: 'Starting stock entered when the item was created', date: new Date().toISOString().slice(0, 10) }, req.user.username);
      return item_id;
    });
    return reply.code(201).send({ itemId: id });
  });
  app.put('/api/items/:id', { preHandler: guard('store') }, async (req) => {
    const id = (req.params as any).id; const b = itemBody.partial().parse(req.body);
    const map: Record<string, string> = { name: 'name', stockGroup: 'stock_group', category: 'category', style: 'style', size: 'size', colour: 'colour', unit: 'unit', standardCost: 'standard_cost', sellingRate: 'selling_rate', hsn: 'hsn', gstRate: 'gst_rate', reorderLevel: 'reorder_level' };
    const sets: string[] = []; const a: unknown[] = [id];
    for (const [k, col] of Object.entries(map)) if ((b as any)[k] !== undefined) { a.push((b as any)[k]); sets.push(`${col}=$${a.length}`); }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    const r = await pool.query(`update items set ${sets.join(',')} where item_id=$1`, a);
    if (!r.rowCount) throw new HttpError(404, 'Item not found');
    await audit(pool, req.user.username, 'update', 'item', id, b);
    return { ok: true };
  });

  // ---------- stock ----------
  app.get('/api/stock/ledger', { preHandler: guard() }, async (req) => {
    const q = req.query as any; if (!q.itemId) throw new HttpError(400, 'itemId required');
    const it = (await pool.query(`select * from stock_on_hand where item_id=$1`, [q.itemId])).rows[0];
    if (!it) throw new HttpError(404, 'Item not found');
    const limit = Math.min(1000, Math.max(1, Number(q.limit ?? 500)));
    const rows = (await pool.query(`select id, moved_at as date, voucher_id, voucher_number, voucher_type, party_name, movement_type, qty_change as stock_change, abs(qty_change) as qty,
        case when qty_change > 0 then 'IN' else 'OUT' end as stock_direction, rate, balance_after as balance, reversed, reverses_id, reason, source, created_by, created_at
      from stock_history where item_id=$1 order by moved_at desc, id desc limit ${limit}`, [q.itemId])).rows;
    return { item: it, rows };
  });
  // full movement history across items, with filters (the "transaction history" of every stock change)
  app.get('/api/stock/movements', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const { p, ps, off } = page(q);
    const w = ['true']; const a: unknown[] = [];
    const add = (cond: string, v: unknown) => { a.push(v); w.push(cond.replaceAll('$$', '$' + a.length)); };
    if (q.itemId) add(`item_id = $$`, q.itemId);
    if (q.q) add(`(item_name ilike $$ or item_id ilike $$ or voucher_number ilike $$)`, `%${q.q}%`);
    if (q.type) add(`movement_type = $$`, q.type);
    if (q.voucherId) add(`voucher_id = $$`, q.voucherId);
    if (q.from) add(`moved_at >= $$`, q.from);
    if (q.to) add(`moved_at <= $$`, q.to);
    if (q.source) add(`source = $$`, q.source);
    const where = w.join(' and ');
    const total = (await pool.query(`select count(*)::int n from stock_history where ${where}`, a)).rows[0].n;
    const rows = (await pool.query(`select id, moved_at as date, item_id, item_name, unit, voucher_id, voucher_number, voucher_type, party_name, movement_type, qty_change, balance_after as balance,
        reversed, reverses_id, reason, source, created_by, created_at from stock_history where ${where} order by moved_at desc, id desc limit ${ps} offset ${off}`, a)).rows;
    return { total, page: p, pageSize: ps, rows };
  });
  app.get('/api/stock/movement-types', { preHandler: guard() }, async () => (await pool.query(`select movement_type, count(*)::int n from stock_movements group by 1 order by 1`)).rows);
  app.get('/api/stock/summary', { preHandler: guard() }, async () => {
    const rows = (await pool.query(`select category, count(*)::int items, round(sum(closing_qty)::numeric,3) qty, round(sum(closing_qty*standard_cost)::numeric,2) value,
        count(*) filter (where closing_qty <= reorder_level and reorder_level > 0)::int low
        from stock_on_hand group by 1 order by 1`)).rows;
    return rows;
  });

  // ---------- parties ----------
  app.get('/api/parties', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const { p, ps, off } = page(q);
    const w = [`role in ('Customer','Supplier')`]; const a: unknown[] = [];
    if (q.role) { a.push(q.role); w.push(`role=$${a.length}`); }
    if (q.q) { a.push(`%${q.q}%`); w.push(`name ilike $${a.length}`); }
    const where = w.join(' and ');
    const total = (await pool.query(`select count(*)::int n from ledgers where ${where}`, a)).rows[0].n;
    const rows = (await pool.query(`select l.*, coalesce((select sum(remaining) from bills b where b.party_ledger_id=l.ledger_id),0) outstanding
      from ledgers l where ${where} order by ledger_id limit ${ps} offset ${off}`, a)).rows;
    return { total, page: p, pageSize: ps, rows };
  });
  const partyBody = z.object({ name: z.string().min(2), role: z.enum(['Customer', 'Supplier']), gstin: z.string().optional(), stateCode: z.string().optional(), creditDays: z.number().int().min(0).default(30), email: z.string().email().optional(), phone: z.string().optional() });
  app.post('/api/parties', { preHandler: guard('sales', 'store') }, async (req, reply) => {
    const b = partyBody.parse(req.body);
    let state = b.stateCode;
    if (b.gstin) { const g = validateGstin(b.gstin); if (!g.valid) throw new HttpError(400, `Invalid GSTIN: ${g.reason}`); state = g.stateCode; }
    if (!state || !STATE_CODES[state]) throw new HttpError(400, 'Valid stateCode (or GSTIN) required for place of supply');
    const id = await tx(async (c) => {
      await c.query(`select pg_advisory_xact_lock(7002)`);
      const m = (await c.query(`select coalesce(max(substring(ledger_id from 2)::int),0)+1 n from ledgers`)).rows[0].n;
      const ledger_id = `L${String(m).padStart(4, '0')}`;
      await c.query(`insert into ledgers(ledger_id,name,group_name,role,billwise,credit_days,email,phone,gstin,state_code) values ($1,$2,$3,$4,true,$5,$6,$7,$8,$9)`,
        [ledger_id, b.name, b.role === 'Customer' ? 'Sundry Debtors' : 'Sundry Creditors', b.role, b.creditDays, b.email ?? null, b.phone ?? null, b.gstin?.toUpperCase() ?? null, state]);
      await audit(c, req.user.username, 'create', 'party', ledger_id);
      return ledger_id;
    });
    return reply.code(201).send({ ledgerId: id });
  });
  app.put('/api/parties/:id', { preHandler: guard('sales', 'store', 'accounts') }, async (req) => {
    const id = (req.params as any).id; const b = partyBody.partial().parse(req.body);
    let state = b.stateCode;
    if (b.gstin) { const g = validateGstin(b.gstin); if (!g.valid) throw new HttpError(400, `Invalid GSTIN: ${g.reason}`); state = g.stateCode; }
    const r = await pool.query(`update ledgers set gstin=coalesce($2,gstin), state_code=coalesce($3,state_code), credit_days=coalesce($4,credit_days), email=coalesce($5,email), phone=coalesce($6,phone)
      where ledger_id=$1 and role in ('Customer','Supplier')`, [id, b.gstin?.toUpperCase() ?? null, state ?? null, b.creditDays ?? null, b.email ?? null, b.phone ?? null]);
    if (!r.rowCount) throw new HttpError(404, 'Party not found');
    await audit(pool, req.user.username, 'update', 'party', id, b);
    return { ok: true };
  });

  // ---------- vouchers ----------
  app.get('/api/vouchers', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const { p, ps, off } = page(q);
    const w = ['true']; const a: unknown[] = [];
    const add = (cond: string, v: unknown) => { a.push(v); w.push(cond.replaceAll('$$', '$' + a.length)); };
    if (q.type) add(`v.voucher_type = $$`, q.type);
    if (q.party) add(`v.party_ledger_id = $$`, q.party);
    if (q.from) add(`v.date >= $$`, q.from);
    if (q.to) add(`v.date <= $$`, q.to);
    if (q.q) add(`(v.voucher_number ilike $$ or v.party_name ilike $$)`, `%${q.q}%`);
    if (q.source) add(`v.source = $$`, q.source);
    const where = w.join(' and ');
    const total = (await pool.query(`select count(*)::int n from vouchers v where ${where}`, a)).rows[0].n;
    const rows = (await pool.query(`select v.*, o.status as tally_status, o.last_error as tally_error from vouchers v left join tally_outbox o on o.voucher_id=v.voucher_id and o.action='create'
      where ${where} order by v.date desc, v.voucher_id desc limit ${ps} offset ${off}`, a)).rows;
    return { total, page: p, pageSize: ps, rows };
  });
  app.get('/api/vouchers/:id', { preHandler: guard() }, async (req) => {
    const id = (req.params as any).id;
    const v = (await pool.query(`select v.*, o.status as tally_status, o.last_error as tally_error, o.attempts from vouchers v left join tally_outbox o on o.voucher_id=v.voucher_id and o.action='create' where v.voucher_id=$1`, [id])).rows[0];
    if (!v) throw new HttpError(404, 'Voucher not found');
    const lines = (await pool.query(`select * from inventory_lines where voucher_id=$1 order by id`, [id])).rows;
    const entries = (await pool.query(`select * from ledger_entries where voucher_id=$1 order by id`, [id])).rows;
    const bills = (await pool.query(`select * from bill_allocations where voucher_id=$1`, [id])).rows;
    return { ...v, lines, entries, bills };
  });
  app.post('/api/vouchers', { preHandler: guard('sales', 'store') }, async (req, reply) => {
    const b = voucherInput.parse(req.body);
    const role = req.user.role;
    const salesTypes = ['Sales', 'Credit Note', 'Sales Order']; const buyTypes = ['Purchase', 'Debit Note', 'Purchase Order'];
    if (role === 'sales' && !salesTypes.includes(b.type)) throw new HttpError(403, 'Sales role can only create sales documents');
    if (role === 'store' && !buyTypes.includes(b.type)) throw new HttpError(403, 'Store role can only create purchase documents');
    const r: any = await tx((c) => createVoucher(c, b, req.user.username));
    return reply.code(r.duplicate ? 200 : 201).send(r);
  });
  app.post('/api/vouchers/:id/cancel', { preHandler: guard('sales', 'store', 'accounts') }, async (req) => {
    const id = (req.params as any).id;
    const v = (await pool.query(`select voucher_type from vouchers where voucher_id=$1`, [id])).rows[0];
    if (!v) throw new HttpError(404, 'Voucher not found');
    const mine: Record<string, string[]> = { sales: ['Sales', 'Credit Note', 'Sales Order'], store: ['Purchase', 'Debit Note', 'Purchase Order', 'Stock Journal', 'Material Out'] };
    if (req.user.role in mine && !mine[req.user.role].includes(v.voucher_type)) throw new HttpError(403, `Role '${req.user.role}' cannot cancel a ${v.voucher_type}`);
    const reason = z.object({ reason: z.string().max(300).optional() }).parse(req.body ?? {}).reason;
    await tx((c) => cancelVoucher(c, id, req.user.username, reason));
    return { ok: true };
  });
  app.get('/api/voucher-kinds', { preHandler: guard() }, async () => VOUCHER_KINDS);

  // ---------- outstanding / bills ----------
  app.get('/api/outstanding', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const { p, ps, off } = page(q);
    const w = [`remaining > 0.005`]; const a: unknown[] = [];
    if (q.kind) { a.push(q.kind); w.push(`bill_kind=$${a.length}`); }
    if (q.party) { a.push(q.party); w.push(`party_ledger_id=$${a.length}`); }
    if (q.status) { a.push(q.status); w.push(`status=$${a.length}`); }
    const where = w.join(' and ');
    const total = (await pool.query(`select count(*)::int n, coalesce(sum(remaining),0) amt from bills where ${where}`, a)).rows[0];
    const rows = (await pool.query(`select * from bills where ${where} order by due_date, bill_reference limit ${ps} offset ${off}`, a)).rows;
    return { total: total.n, amount: total.amt, page: p, pageSize: ps, rows };
  });
}
