import { useState } from 'react';
import { api, qs, download } from '../api';
import { Alert, Btn, Card, Input, Stat, Table, Tabs, inr, num, useAsync } from '../ui';

export default function Gst() {
  const [from, setFrom] = useState('2025-04-01'); const [to, setTo] = useState('2025-09-30');
  const [tab, setTab] = useState('Summary'); const [kind, setKind] = useState('outward');
  const r = { from, to };
  const sum = useAsync(() => api(`/api/gst/summary${qs(r)}`), [from, to]);
  const hsn = useAsync(() => (tab === 'HSN summary' ? api(`/api/gst/hsn${qs(r)}`) : Promise.resolve([])), [from, to, tab]);
  const reg = useAsync(() => (tab === 'Register' ? api(`/api/gst/register${qs({ ...r, kind })}`) : Promise.resolve([])), [from, to, tab, kind]);
  const miss = useAsync(() => (tab === 'Missing GSTIN' ? api('/api/gst/missing-gstin') : Promise.resolve([])), [tab]);
  const s = sum.data;
  const rateCols = [{ h: 'GST %', r: (x: any) => `${x.rate}%` }, { h: 'Taxable', right: true, r: (x: any) => inr(x.taxable) }, { h: 'CGST', right: true, r: (x: any) => inr(x.cgst) }, { h: 'SGST', right: true, r: (x: any) => inr(x.sgst) }, { h: 'IGST', right: true, r: (x: any) => inr(x.igst) }];
  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <h1 className="text-xl font-semibold">GST</h1>
        <div className="flex items-end gap-3"><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <Btn kind="ghost" onClick={() => download(`/api/export/gst-summary.xlsx${qs(r)}`, 'gst-summary.xlsx')}>Export summary</Btn></div>
      </div>
      <Alert error={sum.error} />
      {s && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Outward taxable" value={`₹ ${inr(s.outwardTotal.taxable, 0)}`} sub="sales less credit notes" />
          <Stat label="Output tax" value={`₹ ${inr(s.outwardTotal.cgst + s.outwardTotal.sgst + s.outwardTotal.igst, 0)}`} sub={`CGST ${inr(s.outwardTotal.cgst, 0)} · SGST ${inr(s.outwardTotal.sgst, 0)} · IGST ${inr(s.outwardTotal.igst, 0)}`} />
          <Stat label="Input tax credit" value={`₹ ${inr(s.inwardTotal.cgst + s.inwardTotal.sgst + s.inwardTotal.igst, 0)}`} sub="purchases less debit notes" />
          <Stat label="Net GST payable" value={`₹ ${inr(s.netLiability.total, 0)}`} tone={s.netLiability.total > 0 ? 'warn' : 'good'} sub={`CGST ${inr(s.netLiability.cgst, 0)} · SGST ${inr(s.netLiability.sgst, 0)} · IGST ${inr(s.netLiability.igst, 0)}`} />
        </div>
      )}
      <Tabs tabs={['Summary', 'HSN summary', 'Register', 'Missing GSTIN']} value={tab} onChange={setTab} />
      {tab === 'Summary' && s && <div className="grid gap-4 lg:grid-cols-2"><Card title="Outward supplies by rate"><Table cols={rateCols} rows={s.outward} /></Card><Card title="Inward supplies (ITC) by rate"><Table cols={rateCols} rows={s.inward} /></Card></div>}
      {tab === 'HSN summary' && <Card title="HSN-wise outward supplies"><Alert error={hsn.error} /><Table cols={[{ h: 'HSN', k: 'hsn' }, { h: 'UQC', k: 'unit' }, { h: 'Rate', r: (x: any) => `${x.rate}%` }, { h: 'Qty', right: true, r: (x: any) => num(x.qty) }, { h: 'Taxable', right: true, r: (x: any) => inr(x.taxable) }, { h: 'CGST', right: true, r: (x: any) => inr(x.cgst) }, { h: 'SGST', right: true, r: (x: any) => inr(x.sgst) }, { h: 'IGST', right: true, r: (x: any) => inr(x.igst) }]} rows={hsn.data ?? []} /></Card>}
      {tab === 'Register' && (
        <Card title={`${kind === 'outward' ? 'Outward (sales & credit notes)' : 'Inward (purchases & debit notes)'} register`} right={<><select className="rounded border border-slate-300 px-2 py-1 text-xs" value={kind} onChange={(e) => setKind(e.target.value)}><option value="outward">Outward</option><option value="inward">Inward</option></select><Btn small kind="ghost" onClick={() => download(`/api/export/gst-register.xlsx${qs({ ...r, kind })}`, 'gst-register.xlsx')}>Excel</Btn></>}>
          <div className="max-h-[32rem] overflow-auto"><Table cols={[{ h: 'Voucher', k: 'voucher_number' }, { h: 'Type', k: 'voucher_type' }, { h: 'Date', k: 'date' }, { h: 'Party', k: 'party_name' }, { h: 'GSTIN', r: (x: any) => x.gstin || '-' }, { h: 'POS', k: 'place_of_supply' },
            { h: 'Taxable', right: true, r: (x: any) => inr(x.taxable) }, { h: 'CGST', right: true, r: (x: any) => inr(x.cgst) }, { h: 'SGST', right: true, r: (x: any) => inr(x.sgst) }, { h: 'IGST', right: true, r: (x: any) => inr(x.igst) }]} rows={reg.data ?? []} /></div>
        </Card>
      )}
      {tab === 'Missing GSTIN' && <Card title="Parties without a GSTIN (needed for B2B returns)"><Table cols={[{ h: 'Code', k: 'ledger_id' }, { h: 'Name', k: 'name' }, { h: 'Role', k: 'role' }, { h: 'State', k: 'state_code' }]} rows={miss.data ?? []} /><p className="mt-2 text-xs text-slate-500">Add GSTINs on the Parties page. The demo dataset has none; state codes shown for demo parties are synthetic.</p></Card>}
      <p className="text-xs text-slate-500">Default HSN codes and GST slabs are editable starting points for apparel (5% up to ₹2,500 per piece, 18% above). Confirm them with the client's CA before filing. This module prepares data and registers; it does not file returns.</p>
    </div>
  );
}
