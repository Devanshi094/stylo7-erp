import { useEffect, useRef, useState } from 'react';
import { api, qs, download, session } from '../api';
import { Alert, Badge, Btn, Card, ConfirmModal, TallyDateWarning, Input, ItemPicker, Modal, Pager, Select, Table, Tabs, inr, num, statusTone, today, useAsync, useDebounced } from '../ui';

const GROUPS = {
  sales: { title: 'Sales', types: ['Sales', 'Sales Order', 'Credit Note'], party: 'Customer', roles: ['admin', 'sales'] },
  purchases: { title: 'Purchases', types: ['Purchase', 'Purchase Order', 'Debit Note'], party: 'Supplier', roles: ['admin', 'store'] },
} as const;

function VoucherDetail({ id, onClose, onChanged, canCancel }: { id: string; onClose: () => void; onChanged: () => void; canCancel: boolean }) {
  const v = useAsync(() => api(`/api/vouchers/${id}`), [id]);
  const [err, setErr] = useState<string | null>(null);
  const d = v.data;
  const [cancelling, setCancelling] = useState(false);
  return (
    <Modal wide title={d ? `${d.voucher_type} ${d.voucher_number}` : id} onClose={onClose}>
      <Alert error={err ?? v.error} />
      {d && (<>
        {d.status === 'cancelled' && <Alert error={`Cancelled${d.cancelled_by ? ' by ' + d.cancelled_by : ''}${d.cancel_reason ? ': ' + d.cancel_reason : ''}. Its stock and bill effects were reversed; the original and the reversal both stay in the stock history.`} />}
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <span>Date <b>{d.date}</b></span><span>Party <b>{d.party_name ?? '-'}</b></span><span>Place of supply <b>{d.place_of_supply ?? '-'}</b></span>
          <Badge tone={statusTone(d.status)}>{d.status}</Badge>
          {d.source === 'ims' ? <span>Tally: <Badge tone={statusTone(d.tally_status)}>{d.tally_status ?? 'n/a'}</Badge></span> : <Badge tone="blue">from Tally</Badge>}
        </div>
        {d.tally_error && <Alert error={`Tally: ${d.tally_error}`} />}
        <Table cols={[{ h: 'Item', k: 'item_name' }, { h: 'HSN', k: 'hsn' }, { h: 'Qty', right: true, r: (l: any) => `${num(l.qty, 3)} ${l.unit}` }, { h: 'Rate', right: true, r: (l: any) => inr(l.rate) },
          { h: 'Taxable', right: true, r: (l: any) => inr(l.line_amount) }, { h: 'GST %', right: true, r: (l: any) => l.gst_rate }, { h: 'CGST', right: true, r: (l: any) => inr(l.cgst) }, { h: 'SGST', right: true, r: (l: any) => inr(l.sgst) }, { h: 'IGST', right: true, r: (l: any) => inr(l.igst) }]} rows={d.lines} />
        <div className="mt-3 flex justify-end gap-6 text-sm"><span>Net ₹ {inr(d.net_amount)}</span><span>Tax ₹ {inr(d.tax_amount)}</span><span className="font-semibold">Total ₹ {inr(d.total_amount)}</span></div>
        {d.entries.length > 0 && <div className="mt-4"><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Ledger postings</h4><Table cols={[{ h: 'Ledger', k: 'ledger_name' }, { h: 'Dr', right: true, r: (e: any) => (e.debit ? inr(e.debit) : '') }, { h: 'Cr', right: true, r: (e: any) => (e.credit ? inr(e.credit) : '') }]} rows={d.entries} /></div>}
        <div className="mt-5 flex justify-between">
          <div className="flex gap-2">{d.source === 'ims' && <Btn kind="ghost" small onClick={async () => { const x = await fetch(`/api/tally/preview/${id}`, { headers: { Authorization: `Bearer ${session.token}` } }).then((r) => r.text()); const w = window.open('', '_blank'); if (w) { w.document.write(`<pre style="white-space:pre-wrap;font:12px monospace">${x.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`); } }}>Preview Tally XML</Btn>}</div>
          {canCancel && d.source === 'ims' && d.status === 'posted' && d.tally_status !== 'sending' && <Btn kind="danger" small onClick={() => setCancelling(true)}>Cancel voucher</Btn>}
        </div>
      </>)}
      {cancelling && d && (
        <ConfirmModal title={`Cancel ${d.voucher_number}?`} danger askReason confirmLabel="Yes, cancel it" onClose={() => setCancelling(false)}
          onConfirm={async (reason) => { await api(`/api/vouchers/${id}/cancel`, { body: { reason } }); onChanged(); onClose(); }}>
          <p>The stock goes back, the bill is removed and a reversal line is added to the stock history. Nothing is deleted from the history.</p>
          {d.tally_status === 'sent' ? <p className="rounded bg-amber-50 p-2 text-amber-800">This document is already in Tally. It will be deleted from Tally automatically within a minute, as long as Tally is open.</p>
            : <p>It has not reached Tally yet, so nothing will be sent.</p>}
        </ConfirmModal>)}
    </Modal>
  );
}

interface Line { itemId: string; name: string; unit: string; stock: number; qty: number; rate: number }

function NewVoucher({ group, type: t0, onClose, onDone }: { group: keyof typeof GROUPS; type: string; onClose: () => void; onDone: (r: any) => void }) {
  const g = GROUPS[group];
  const [type, setType] = useState(t0);
  const [date, setDate] = useState(today());
  const [due, setDue] = useState('');
  const [party, setParty] = useState('');
  const [ref, setRef] = useState('');
  const [narr, setNarr] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestKey = useRef(crypto.randomUUID());   // the same key is re-sent on retry, so a double click or a slow network can never create two documents
  const parties = useAsync(() => api(`/api/parties${qs({ role: g.party, pageSize: 500 })}`), []);
  const refs = useAsync(() => (party && (type === 'Credit Note' || type === 'Debit Note') ? api(`/api/vouchers${qs({ type: group === 'sales' ? 'Sales' : 'Purchase', party, pageSize: 100 })}`) : Promise.resolve(null)), [party, type]);
  useEffect(() => { setRef(''); }, [party, type]);
  const isOrder = type.endsWith('Order'), isNote = type.endsWith('Note');
  const outward = group === 'sales' ? type !== 'Credit Note' : type === 'Debit Note';
  const add = (it: any) => setLines((ls) => (ls.some((l) => l.itemId === it.item_id) ? ls : [...ls, { itemId: it.item_id, name: it.name, unit: it.unit, stock: Number(it.closing_qty), qty: 1, rate: Number(group === 'sales' ? it.selling_rate : it.standard_cost) }]));
  const upd = (i: number, k: 'qty' | 'rate', v: number) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const net = lines.reduce((s, l) => s + l.qty * l.rate, 0);
  const over = outward && !isOrder && lines.some((l) => l.qty > l.stock);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = { type, date, partyLedgerId: party, clientRequestId: requestKey.current, lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, rate: l.rate })) };
      if (narr) body.narration = narr; if (isOrder && due) body.dueDate = due; if (isNote && ref) body.refVoucherId = ref;
      onDone(await api('/api/vouchers', { body }));
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={`New ${type}`} onClose={onClose}>
      <Alert error={err} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Select label="Document" value={type} onChange={(e) => setType(e.target.value)} options={[...g.types]} />
        <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <div className="col-span-2"><Select label={g.party} value={party} onChange={(e) => setParty(e.target.value)} blank={`Select ${g.party.toLowerCase()}…`} options={(parties.data?.rows ?? []).map((p: any) => ({ value: p.ledger_id, label: `${p.name} · ${p.state_code ?? ''}` }))} /></div>
        {isOrder && <Input label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} />}
        {isNote && <div className="col-span-2"><Select label="Against invoice (optional)" value={ref} onChange={(e) => setRef(e.target.value)} blank="On account" options={(refs.data?.rows ?? []).map((v: any) => ({ value: v.voucher_id, label: `${v.voucher_number} · ${v.date} · ₹${inr(v.total_amount)}` }))} /></div>}
        <div className="col-span-2 md:col-span-4"><Input label="Narration" value={narr} onChange={(e) => setNarr(e.target.value)} /></div>
      </div>
      <TallyDateWarning date={date} />
      <div className="mt-4"><ItemPicker api={(q) => api(`/api/items${qs({ q, pageSize: 15 })}`)} onPick={add} placeholder="Add item: type name or code…" /></div>
      <div className="mt-3">
        <Table cols={[{ h: 'Item', r: (l: Line) => <>{l.name}{outward && !isOrder && l.qty > l.stock && <Badge tone="red">only {num(l.stock, 1)} in stock</Badge>}</> },
          { h: 'Qty', right: true, w: 'w-28', r: (l: Line) => <input type="number" min={0} step="any" className="w-24 rounded border border-slate-300 px-2 py-1 text-right" value={l.qty} onChange={(e) => upd(lines.indexOf(l), 'qty', Number(e.target.value))} /> },
          { h: 'Rate', right: true, w: 'w-28', r: (l: Line) => <input type="number" min={0} step="any" className="w-24 rounded border border-slate-300 px-2 py-1 text-right" value={l.rate} onChange={(e) => upd(lines.indexOf(l), 'rate', Number(e.target.value))} /> },
          { h: 'Amount', right: true, r: (l: Line) => inr(l.qty * l.rate) }, { h: '', r: (l: Line) => <button className="text-red-500" onClick={() => setLines(lines.filter((x) => x !== l))}>remove</button> }]} rows={lines} empty="Add items above" />
      </div>
      <div className="mt-3 flex items-center justify-between">
        <p className="text-xs text-slate-500">GST is calculated on save from each item's rate and the party's state (CGST+SGST in-state, IGST otherwise).</p>
        <div className="text-right"><div className="text-sm">Taxable ₹ {inr(net)}</div></div>
      </div>
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn disabled={busy || !party || !lines.length || over || lines.some((l) => !(l.qty > 0))} onClick={save}>Save {type}</Btn></div>
    </Modal>
  );
}

export default function Documents({ group }: { group: keyof typeof GROUPS }) {
  const g = GROUPS[group];
  const [type, setType] = useState<string>(g.types[0]);
  const [q, setQ] = useState(''); const [page, setPage] = useState(1);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const dq = useDebounced(q);
  useEffect(() => { setType(g.types[0]); setPage(1); }, [group]);
  const list = useAsync(() => api(`/api/vouchers${qs({ type, q: dq, from, to, page, pageSize: 50 })}`), [type, dq, from, to, page]);
  const role = session.user?.role ?? '';
  const canCreate = g.roles.includes(role as any);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">{g.title}</h1>
        <div className="flex gap-2">{group === 'sales' && <Btn kind="ghost" onClick={() => download(`/api/export/sales-register.xlsx${qs({ from, to })}`, 'sales-register.xlsx')}>Export register</Btn>}{canCreate && <Btn onClick={() => setCreating(true)}>New {type}</Btn>}</div></div>
      <Tabs tabs={[...g.types]} value={type} onChange={(t) => { setType(t); setPage(1); }} />
      <Alert ok={msg} />
      <Card>
        <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Input label="Search" placeholder="number or party" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <Alert error={list.error} />
        <Table onRow={(r: any) => setOpen(r.voucher_id)} cols={[{ h: 'Number', k: 'voucher_number' }, { h: 'Date', k: 'date' }, { h: 'Party', k: 'party_name' },
          { h: 'Net', right: true, r: (r: any) => inr(r.net_amount) }, { h: 'Tax', right: true, r: (r: any) => inr(r.tax_amount) }, { h: 'Total', right: true, r: (r: any) => inr(r.total_amount) },
          { h: 'Status', r: (r: any) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
          { h: 'Tally', r: (r: any) => (r.source === 'ims' ? <Badge tone={statusTone(r.tally_status)}>{r.tally_status ?? '-'}</Badge> : <span className="text-xs text-slate-400">in Tally</span>) }]} rows={list.data?.rows ?? []} />
        {list.data && <Pager page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </Card>
      {open && <VoucherDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} canCancel={canCreate || role === 'accounts'} />}
      {creating && <NewVoucher group={group} type={type} onClose={() => setCreating(false)} onDone={(r) => { setCreating(false); setMsg(`Created ${r.voucherNumber}: taxable ₹${inr(r.net)}, GST ₹${inr(r.tax)}, total ₹${inr(r.total)}. Queued for Tally.`); list.reload(); }} />}
    </div>
  );
}
