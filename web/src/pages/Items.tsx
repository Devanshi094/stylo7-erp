import { useState } from 'react';
import { api, qs, download, session } from '../api';
import { Alert, Badge, Btn, Card, Input, Modal, MOVEMENT_LABEL, Pager, Select, Table, inr, num, useAsync, useDebounced } from '../ui';
import { AdjustStock } from './StockHistory';

function ItemDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const led = useAsync(() => api(`/api/stock/ledger?itemId=${id}`), [id]);
  const bom = useAsync(() => api(`/api/boms/${id}`), [id]);
  const it = led.data?.item;
  const [adj, setAdj] = useState(false);
  return (
    <Modal wide title={it ? `${it.name} (${it.item_id})` : id} onClose={onClose}>
      <Alert error={led.error} />
      {it && (
        <div className="mb-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
          <div><div className="text-xs text-slate-500">In stock</div><div className="text-lg font-semibold">{num(it.closing_qty, 2)} {it.unit}</div></div>
          <div><div className="text-xs text-slate-500">Std cost</div><div className="text-lg font-semibold">₹ {inr(it.standard_cost)}</div></div>
          <div><div className="text-xs text-slate-500">Selling rate</div><div className="text-lg font-semibold">₹ {inr(it.selling_rate)}</div></div>
          <div><div className="text-xs text-slate-500">HSN / GST</div><div className="text-lg font-semibold">{it.hsn || '-'} / {it.gst_rate}%</div></div>
          <div><div className="text-xs text-slate-500">Reorder level</div><div className="text-lg font-semibold">{num(it.reorder_level)}</div></div>
        </div>
      )}
      {bom.data?.components?.length > 0 && (
        <Card title={`Bill of materials · unit cost ₹ ${inr(bom.data.unitCost)}`} className="mb-4">
          <Table cols={[{ h: 'Component', k: 'name' }, { h: 'Qty / piece', right: true, r: (r: any) => `${num(r.qty_per_piece, 3)} ${r.component_unit}` }, { h: 'In stock', right: true, r: (r: any) => num(r.closing_qty, 1) }]} rows={bom.data.components} />
        </Card>
      )}
      {adj && it && <AdjustStock item={it} onClose={() => setAdj(false)} onDone={() => setAdj(false)} />}
      <Card title="Stock history (latest 500 movements)" right={['admin', 'store'].includes(session.user?.role ?? '') ? <Btn small kind="ghost" onClick={() => setAdj(true)}>Adjust stock</Btn> : undefined}>
        <div className="max-h-80 overflow-auto">
          <Table cols={[{ h: 'Date', k: 'date' }, { h: 'Document', k: 'voucher_number' }, { h: 'What', r: (r: any) => <Badge tone={r.movement_type === 'REVERSAL' ? 'amber' : 'slate'}>{MOVEMENT_LABEL[r.movement_type] ?? r.movement_type}</Badge> },
            { h: 'Qty', right: true, r: (r: any) => <span className={r.stock_change < 0 ? 'text-red-600' : 'text-emerald-600'}>{r.stock_change > 0 ? '+' : ''}{num(r.stock_change, 3)}</span> },
            { h: 'Balance', right: true, r: (r: any) => num(r.balance, 3) }, { h: 'Why', r: (r: any) => <span className="text-xs text-slate-500">{r.reason ?? ''}{r.reversed ? ' (cancelled later)' : ''}</span> }]} rows={led.data?.rows ?? []} />
        </div>
      </Card>
    </Modal>
  );
}

function NewItem({ meta, onClose, onDone }: { meta: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ name: '', unit: 'pcs', category: '', stockGroup: '', standardCost: 0, sellingRate: 0, openingQty: 0, hsn: '', gstRate: 5, reorderLevel: 0 });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const save = async () => {
    try {
      const b = { ...f }; for (const k of ['category', 'stockGroup', 'hsn']) if (!b[k]) delete b[k];
      await api('/api/items', { body: b }); onDone();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <Modal title="New item" onClose={onClose}>
      <Alert error={err} />
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Input label="Name (must match the Tally stock item name)" value={f.name} onChange={set('name')} /></div>
        <Select label="Unit" value={f.unit} onChange={set('unit')} options={meta.units} />
        <Select label="Category" value={f.category} onChange={set('category')} blank="—" options={meta.categories} />
        <Select label="Stock group" value={f.stockGroup} onChange={set('stockGroup')} blank="—" options={meta.groups} />
        <Input label="HSN (4–8 digits)" value={f.hsn} onChange={set('hsn')} />
        <Input label="GST rate %" type="number" value={f.gstRate} onChange={set('gstRate')} />
        <Input label="Standard cost" type="number" value={f.standardCost} onChange={set('standardCost')} />
        <Input label="Selling rate" type="number" value={f.sellingRate} onChange={set('sellingRate')} />
        <Input label="Starting stock (optional)" type="number" value={f.openingQty} onChange={set('openingQty')} />
        <Input label="Reorder level" type="number" value={f.reorderLevel} onChange={set('reorderLevel')} />
      </div>
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save}>Create item</Btn></div>
    </Modal>
  );
}

export default function Items() {
  const [f, setF] = useState({ q: '', category: '', style: '', size: '', colour: '', low: false });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const dq = useDebounced(f.q);
  const meta = useAsync(() => api('/api/meta'), []);
  const list = useAsync(() => api(`/api/items${qs({ ...f, q: dq, low: f.low ? '1' : '', page, pageSize: 50 })}`), [dq, f.category, f.style, f.size, f.colour, f.low, page]);
  const canEdit = ['admin', 'store'].includes(session.user?.role ?? '');
  const m = meta.data;
  const upd = (k: string) => (e: any) => { setPage(1); setF({ ...f, [k]: k === 'low' ? e.target.checked : e.target.value }); };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Items & Stock</h1>
        <div className="flex gap-2"><Btn kind="ghost" onClick={() => download('/api/export/stock.xlsx', 'stock.xlsx')}>Export Excel</Btn>{canEdit && <Btn onClick={() => setAdding(true)}>New item</Btn>}</div>
      </div>
      <Card>
        <div className="mb-3 grid grid-cols-2 items-end gap-3 md:grid-cols-6">
          <Input label="Search" placeholder="name or code" value={f.q} onChange={upd('q')} />
          <Select label="Category" value={f.category} onChange={upd('category')} blank="All" options={m?.categories ?? []} />
          <Select label="Style" value={f.style} onChange={upd('style')} blank="All" options={m?.styles ?? []} />
          <Select label="Size" value={f.size} onChange={upd('size')} blank="All" options={m?.sizes ?? []} />
          <Select label="Colour" value={f.colour} onChange={upd('colour')} blank="All" options={m?.colours ?? []} />
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.low} onChange={upd('low')} />Low stock only</label>
        </div>
        <Alert error={list.error} />
        <Table onRow={(r: any) => setOpen(r.item_id)} cols={[
          { h: 'Code', k: 'item_id' }, { h: 'Name', k: 'name' }, { h: 'Category', k: 'category' },
          { h: 'Stock', right: true, r: (r: any) => <>{num(r.closing_qty, 2)} <span className="text-slate-400">{r.unit}</span> {r.low && <Badge tone="amber">low</Badge>}</> },
          { h: 'Std cost', right: true, r: (r: any) => inr(r.standard_cost) }, { h: 'Value', right: true, r: (r: any) => inr(r.stock_value, 0) },
          { h: 'HSN', k: 'hsn' }, { h: 'GST %', right: true, r: (r: any) => r.gst_rate },
        ]} rows={list.data?.rows ?? []} />
        {list.data && <Pager page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </Card>
      {open && <ItemDetail id={open} onClose={() => setOpen(null)} />}
      {adding && m && <NewItem meta={m} onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} />}
    </div>
  );
}
