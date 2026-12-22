import { useState } from 'react';
import { api, qs, session } from '../api';
import { Alert, Badge, Btn, Card, Input, ItemPicker, Modal, Select, Table, Tabs, inr, num, statusTone, today, useAsync } from '../ui';

const itemSearch = (cat?: string) => (q: string) => api(`/api/items${qs({ q, category: cat, pageSize: 15 })}`);

function Variance({ id, onClose }: { id: number; onClose: () => void }) {
  const v = useAsync(() => api(`/api/production-orders/${id}/variance`), [id]);
  const total = (v.data ?? []).reduce((s: number, r: any) => s + r.variance_value, 0);
  return (
    <Modal wide title="BOM variance (actual vs planned consumption)" onClose={onClose}>
      <Alert error={v.error} />
      <Table cols={[{ h: 'Component', k: 'name' }, { h: 'Planned', right: true, r: (r: any) => `${num(r.planned_qty, 3)} ${r.unit}` }, { h: 'Actual', right: true, r: (r: any) => `${num(r.actual_qty, 3)} ${r.unit}` },
        { h: 'Variance', right: true, r: (r: any) => <span className={r.variance_qty > 0.0005 ? 'text-red-600' : r.variance_qty < -0.0005 ? 'text-amber-600' : ''}>{r.variance_qty > 0 ? '+' : ''}{num(r.variance_qty, 3)}</span> }, { h: 'Value ₹', right: true, r: (r: any) => inr(r.variance_value) }]} rows={v.data ?? []} />
      <p className="mt-3 text-right text-sm">Net variance value: <b>₹ {inr(total)}</b> <span className="text-slate-500">(positive = used more than the BOM)</span></p>
    </Modal>
  );
}

function Orders() {
  const list = useAsync(() => api('/api/production-orders'), []);
  const [item, setItem] = useState<any>(null);
  const [qty, setQty] = useState(100);
  const [date, setDate] = useState(today());
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const [vid, setVid] = useState<number | null>(null);
  const canWrite = ['admin', 'store'].includes(session.user?.role ?? '');
  const bom = useAsync(() => (item ? api(`/api/boms/${item.item_id}`) : Promise.resolve(null)), [item?.item_id]);
  const run = async (fn: () => Promise<any>, msg: string) => { setErr(null); setOk(null); try { await fn(); setOk(msg); list.reload(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="space-y-4">
      <Alert error={err} ok={ok} />
      {canWrite && (
        <Card title="New production order">
          <div className="grid items-end gap-3 md:grid-cols-4">
            <div className="md:col-span-2"><div className="mb-1 text-xs font-medium text-slate-600">Finished item {item && <b className="text-slate-800">· {item.name}</b>}</div><ItemPicker api={itemSearch()} onPick={setItem} /></div>
            <Input label="Quantity" type="number" value={qty} onChange={(e) => setQty(Number(e.target.value))} />
            <Btn disabled={!item || qty <= 0} onClick={() => run(() => api('/api/production-orders', { body: { finishedItemId: item.item_id, qty, plannedDate: date } }), 'Production order created')}>Create order</Btn>
          </div>
          {bom.data?.components && <div className="mt-3 text-xs text-slate-600"><b>Material required for {qty}:</b> {bom.data.components.map((c: any) => `${c.name} ${num(c.qty_per_piece * qty, 2)} ${c.component_unit}${c.qty_per_piece * qty > c.closing_qty ? ' ⚠ short' : ''}`).join(' · ')}</div>}
        </Card>
      )}
      <Card title="Production orders">
        <div className="mb-2 max-w-[10rem]"><Input label="Completion date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <Table cols={[{ h: 'Order', k: 'number' }, { h: 'Item', k: 'item_name' }, { h: 'Qty', right: true, r: (r: any) => num(r.qty) }, { h: 'Status', r: (r: any) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: 'Completed', r: (r: any) => r.completed_date ?? '-' },
          { h: '', r: (r: any) => (
            <div className="flex gap-2">
              {r.status === 'planned' && canWrite && <><Btn small onClick={() => run(() => api(`/api/production-orders/${r.id}/complete`, { body: { date } }), `${r.number} completed (BOM consumed, stock journal queued for Tally)`)}>Complete</Btn><Btn small kind="ghost" onClick={() => run(() => api(`/api/production-orders/${r.id}/cancel`, { body: {} }), `${r.number} cancelled`)}>Cancel</Btn></>}
              {r.status === 'completed' && <Btn small kind="ghost" onClick={() => setVid(r.id)}>Variance</Btn>}
            </div>) }]} rows={list.data ?? []} />
      </Card>
      {vid && <Variance id={vid} onClose={() => setVid(null)} />}
    </div>
  );
}

function Boms() {
  const [item, setItem] = useState<any>(null);
  const bom = useAsync(() => (item ? api(`/api/boms/${item.item_id}`) : Promise.resolve(null)), [item?.item_id]);
  const [edit, setEdit] = useState<Record<string, number> | null>(null);
  const [adding, setAdding] = useState<any[]>([]);
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const canWrite = ['admin', 'store'].includes(session.user?.role ?? '');
  const comps = bom.data?.components ?? [];
  const save = async () => {
    try {
      const m = { ...(edit ?? Object.fromEntries(comps.map((c: any) => [c.component_item_id, Number(c.qty_per_piece)]))) };
      for (const a of adding) m[a.item_id] = m[a.item_id] ?? 1;
      await api(`/api/boms/${item.item_id}`, { method: 'PUT', body: { components: Object.entries(m).filter(([, q]) => q > 0).map(([itemId, qtyPerPiece]) => ({ itemId, qtyPerPiece })) } });
      setOk('BOM saved'); setEdit(null); setAdding([]); bom.reload();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <Card title="Bill of materials">
      <Alert error={err} ok={ok} />
      <div className="max-w-md"><div className="mb-1 text-xs font-medium text-slate-600">Finished item {item && <b className="text-slate-800">· {item.name}</b>}</div><ItemPicker api={itemSearch()} onPick={(i) => { setItem(i); setEdit(null); setAdding([]); setOk(null); }} /></div>
      {item && (
        <div className="mt-4">
          <Table cols={[{ h: 'Component', k: 'name' }, { h: 'Qty per piece', right: true, r: (r: any) => canWrite ? <input type="number" step="any" className="w-24 rounded border border-slate-300 px-2 py-1 text-right" value={edit?.[r.component_item_id] ?? Number(r.qty_per_piece)} onChange={(e) => setEdit({ ...(edit ?? Object.fromEntries(comps.map((c: any) => [c.component_item_id, Number(c.qty_per_piece)]))), [r.component_item_id]: Number(e.target.value) })} /> : num(r.qty_per_piece, 3) },
            { h: 'Unit', k: 'component_unit' }, { h: 'Std cost', right: true, r: (r: any) => inr(r.standard_cost) }, { h: 'In stock', right: true, r: (r: any) => num(r.closing_qty, 1) }]} rows={comps} />
          {canWrite && <div className="mt-3 grid items-end gap-3 md:grid-cols-3"><div className="md:col-span-2"><div className="mb-1 text-xs text-slate-600">Add component {adding.map((a) => a.name).join(', ')}</div><ItemPicker api={itemSearch()} onPick={(i) => setAdding([...adding, i])} /></div><Btn onClick={save}>Save BOM</Btn></div>}
          <p className="mt-2 text-sm text-slate-600">Cost per piece at standard cost: <b>₹ {inr(bom.data?.unitCost)}</b></p>
        </div>
      )}
    </Card>
  );
}

function JobWork() {
  const list = useAsync(() => api('/api/job-work'), []);
  const sup = useAsync(() => api('/api/parties?role=Supplier&pageSize=500'), []);
  const [supplier, setSupplier] = useState(''); const [date, setDate] = useState(today());
  const [lines, setLines] = useState<{ item: any; qty: number }[]>([]);
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const canWrite = ['admin', 'store'].includes(session.user?.role ?? '');
  const save = async () => {
    setErr(null);
    try { const r = await api('/api/job-work/material-out', { body: { date, supplierLedgerId: supplier, lines: lines.map((l) => ({ itemId: l.item.item_id, qty: l.qty })) } }); setOk(`Material Out ${r.voucherId} created`); setLines([]); list.reload(); } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="space-y-4">
      {canWrite && (
        <Card title="Issue material for job work (Material Out)">
          <Alert error={err} ok={ok} />
          <div className="grid gap-3 md:grid-cols-3"><Select label="Job-work supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} blank="Select…" options={(sup.data?.rows ?? []).map((p: any) => ({ value: p.ledger_id, label: p.name }))} /><Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="mt-3"><ItemPicker api={itemSearch()} onPick={(i) => setLines((l) => (l.some((x) => x.item.item_id === i.item_id) ? l : [...l, { item: i, qty: 1 }]))} /></div>
          <Table cols={[{ h: 'Item', r: (l: any) => l.item.name }, { h: 'In stock', right: true, r: (l: any) => num(l.item.closing_qty, 1) }, { h: 'Issue qty', right: true, r: (l: any) => <input type="number" step="any" className="w-24 rounded border border-slate-300 px-2 py-1 text-right" value={l.qty} onChange={(e) => setLines(lines.map((x) => (x === l ? { ...x, qty: Number(e.target.value) } : x)))} /> }]} rows={lines} empty="Add materials above" />
          <div className="mt-3 flex justify-end"><Btn disabled={!supplier || !lines.length} onClick={save}>Create Material Out</Btn></div>
        </Card>
      )}
      <Card title="Job-work issues"><Table cols={[{ h: 'Voucher', k: 'voucher_number' }, { h: 'Date', k: 'date' }, { h: 'Supplier', k: 'party_name' }, { h: 'Value', right: true, r: (r: any) => inr(r.net_amount) }, { h: 'Tally', r: (r: any) => <Badge tone={statusTone(r.tally_status)}>{r.tally_status ?? 'in Tally'}</Badge> }]} rows={list.data ?? []} /></Card>
    </div>
  );
}

function ScrapWip() {
  const list = useAsync(() => api('/api/production/wip-scrap'), []);
  const [out, setOut] = useState<{ item: any; qty: number }[]>([]);
  const [inn, setInn] = useState<{ item: any; qty: number }[]>([]);
  const [date, setDate] = useState(today());
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const canWrite = ['admin', 'store'].includes(session.user?.role ?? '');
  const ed = (rows: any[], set: any) => <Table cols={[{ h: 'Item', r: (l: any) => l.item.name }, { h: 'Stock', right: true, r: (l: any) => num(l.item.closing_qty, 1) }, { h: 'Qty', right: true, r: (l: any) => <input type="number" step="any" className="w-24 rounded border border-slate-300 px-2 py-1 text-right" value={l.qty} onChange={(e) => set(rows.map((x) => (x === l ? { ...x, qty: Number(e.target.value) } : x)))} /> }]} rows={rows} empty="None" />;
  const save = async () => {
    setErr(null);
    try { const r = await api('/api/stock-journals', { body: { date, narration: 'Manual stock transfer (WIP / scrap / rework)', out: out.map((l) => ({ itemId: l.item.item_id, qty: l.qty })), in: inn.map((l) => ({ itemId: l.item.item_id, qty: l.qty })) } }); setOk(`Stock Journal ${r.voucherId} created`); setOut([]); setInn([]); list.reload(); } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="space-y-4">
      <Card title="WIP and scrap on hand"><Table cols={[{ h: 'Item', k: 'name' }, { h: 'Type', k: 'category' }, { h: 'Qty', right: true, r: (r: any) => `${num(r.closing_qty, 2)} ${r.unit}` }]} rows={list.data ?? []} /></Card>
      {canWrite && (
        <Card title="Stock journal (move material to WIP, record scrap or rework)">
          <Alert error={err} ok={ok} />
          <div className="grid gap-4 md:grid-cols-2">
            <div><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Consume (out)</h4><ItemPicker api={itemSearch()} onPick={(i) => setOut((l) => [...l, { item: i, qty: 1 }])} />{ed(out, setOut)}</div>
            <div><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Produce (in)</h4><ItemPicker api={itemSearch()} onPick={(i) => setInn((l) => [...l, { item: i, qty: 1 }])} />{ed(inn, setInn)}</div>
          </div>
          <div className="mt-3 flex items-end justify-end gap-3"><Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /><Btn disabled={!out.length || !inn.length} onClick={save}>Post stock journal</Btn></div>
        </Card>
      )}
    </div>
  );
}

export default function Production() {
  const [tab, setTab] = useState('Orders');
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Production</h1>
      <Tabs tabs={['Orders', 'BOM', 'Job work', 'WIP & scrap']} value={tab} onChange={setTab} />
      {tab === 'Orders' && <Orders />}{tab === 'BOM' && <Boms />}{tab === 'Job work' && <JobWork />}{tab === 'WIP & scrap' && <ScrapWip />}
    </div>
  );
}
