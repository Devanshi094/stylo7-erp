import { useState } from 'react';
import { api, qs, session } from '../api';
import { Alert, Badge, Btn, Card, Input, Modal, MOVEMENT_LABEL, Pager, Select, Table, ItemPicker, TallyDateWarning, num, today, useAsync, useDebounced } from '../ui';

export function AdjustStock({ item, onClose, onDone }: { item?: { item_id: string; name: string; unit: string; closing_qty: number | string }; onClose: () => void; onDone: (m: string) => void }) {
  const [it, setIt] = useState<any>(item ?? null);
  const [dir, setDir] = useState<'IN' | 'OUT'>('OUT');
  const [qty, setQty] = useState(1); const [reason, setReason] = useState(''); const [note, setNote] = useState(''); const [date, setDate] = useState(today());
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const reasons = useAsync(() => api('/api/stock/adjustment-reasons'), []);
  const [key] = useState(() => crypto.randomUUID());
  const stock = Number(it?.closing_qty ?? 0);
  const bad = !it || !reason || !(qty > 0) || (dir === 'OUT' && qty > stock);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api('/api/stock/adjustments', { body: { itemId: it.item_id, direction: dir, qty, reason, note: note || undefined, date, clientRequestId: key } }); onDone(`Stock adjusted: ${r.voucherId}. Sent to Tally with the next sync.`); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Adjust stock" onClose={onClose}>
      <Alert error={err} />
      <p className="mb-3 text-sm text-slate-600">Use this only for a counted difference, damage or loss. Sales, purchases and production already update stock by themselves.</p>
      {!it ? <ItemPicker api={(q) => api(`/api/items${qs({ q, pageSize: 15 })}`)} onPick={setIt} /> :
        <div className="mb-3 flex items-center justify-between rounded bg-slate-50 p-2 text-sm"><span><b>{it.name}</b> · in stock <b>{num(stock, 3)} {it.unit}</b></span>{!item && <button className="text-indigo-600" onClick={() => setIt(null)}>change</button>}</div>}
      <div className="grid grid-cols-2 gap-3">
        <Select label="What happened" value={dir} onChange={(e) => setDir(e.target.value as any)} options={[{ value: 'OUT', label: 'Stock is LESS than the books (remove)' }, { value: 'IN', label: 'Stock is MORE than the books (add)' }]} />
        <Input label="Quantity" type="number" min={0} step="any" value={qty} onChange={(e) => setQty(Number(e.target.value))} />
        <Select label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} blank="Choose a reason…" options={reasons.data ?? []} />
        <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <div className="col-span-2"><Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      <TallyDateWarning date={date} />
      {dir === 'OUT' && it && qty > stock && <p className="mt-2 text-sm text-red-600">You cannot remove more than is in stock ({num(stock, 3)}).</p>}
      {it && !bad && <p className="mt-3 rounded bg-indigo-50 p-2 text-sm text-indigo-800">Stock of {it.name} will go from {num(stock, 3)} to <b>{num(stock + (dir === 'IN' ? qty : -qty), 3)}</b>.</p>}
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy || bad} onClick={save}>Save adjustment</Btn></div>
    </Modal>
  );
}

export default function StockHistory() {
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(1);
  const [adjust, setAdjust] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const dq = useDebounced(q);
  const types = useAsync(() => api('/api/stock/movement-types'), []);
  const list = useAsync(() => api(`/api/stock/movements${qs({ q: dq, type, from, to, page, pageSize: 50 })}`), [dq, type, from, to, page]);
  const canAdjust = ['admin', 'store'].includes(session.user?.role ?? '');
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><div><h1 className="text-xl font-semibold">Stock history</h1><p className="text-sm text-slate-500">Every change to stock, newest first. Nothing here can be edited or deleted; a cancellation adds a reversal line.</p></div>
        {canAdjust && <Btn onClick={() => setAdjust(true)}>Adjust stock</Btn>}</div>
      <Alert ok={msg} />
      <Card>
        <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Input label="Search item or document" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <Select label="Type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} blank="All types" options={(types.data ?? []).map((t: any) => ({ value: t.movement_type, label: `${MOVEMENT_LABEL[t.movement_type] ?? t.movement_type} (${t.n})` }))} />
          <Input label="From" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /><Input label="To" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        </div>
        <Alert error={list.error} />
        <Table cols={[{ h: 'Date', k: 'date' }, { h: 'Item', r: (r: any) => <>{r.item_name} <span className="text-xs text-slate-400">{r.item_id}</span></> },
          { h: 'What', r: (r: any) => <Badge tone={r.movement_type === 'REVERSAL' ? 'amber' : Number(r.qty_change) < 0 ? 'red' : 'green'}>{MOVEMENT_LABEL[r.movement_type] ?? r.movement_type}</Badge> },
          { h: 'Document', r: (r: any) => r.voucher_number ?? '-' },
          { h: 'Change', right: true, r: (r: any) => <span className={Number(r.qty_change) < 0 ? 'text-red-600' : 'text-emerald-600'}>{Number(r.qty_change) > 0 ? '+' : ''}{num(r.qty_change, 3)}</span> },
          { h: 'Balance', right: true, r: (r: any) => num(r.balance, 3) },
          { h: 'Why / who', r: (r: any) => <span className="text-xs text-slate-500">{[r.reason, r.created_by].filter(Boolean).join(' · ')}{r.reversed ? ' · later cancelled' : ''}</span> }]} rows={list.data?.rows ?? []} empty="No stock movements match" />
        {list.data && <Pager page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </Card>
      {adjust && <AdjustStock onClose={() => setAdjust(false)} onDone={(m) => { setAdjust(false); setMsg(m); }} />}
    </div>
  );
}
