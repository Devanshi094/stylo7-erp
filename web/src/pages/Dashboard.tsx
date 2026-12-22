import { Link } from 'react-router-dom';
import { api } from '../api';
import { Alert, Badge, Bars, Card, ColumnChart, Stat, statusTone, inr, num, useAsync } from '../ui';

export default function Dashboard() {
  const { data: d, error, loading } = useAsync(() => api('/api/dashboard'), []);
  if (loading && !d) return <div className="text-slate-500">Loading…</div>;
  if (!d) return <Alert error={error} />;
  const od = (x: any) => x.overdue > 0;
  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between"><h1 className="text-xl font-semibold">Dashboard</h1><span className="text-sm text-slate-500">Data as of {d.asOf}</span></div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Finished goods value" value={`₹ ${inr(d.stock.fg_value, 0)}`} sub="at standard cost" />
        <Stat label="Raw material value" value={`₹ ${inr(d.stock.rm_value, 0)}`} sub="at standard cost" />
        <Stat label="Low-stock items" value={d.stock.low_items} tone={d.stock.low_items ? 'warn' : 'good'} sub={<Link className="text-indigo-600" to="/reports">view report</Link>} />
        <Stat label="Sales, last 30 days" value={`₹ ${inr(d.sales30.v, 0)}`} sub={`${d.sales30.n} invoices`} />
        <Stat label="Receivables" value={`₹ ${inr(d.receivables.total, 0)}`} tone={od(d.receivables) ? 'warn' : undefined} sub={`overdue ₹ ${inr(d.receivables.overdue, 0)} · ${d.receivables.n} bills`} />
        <Stat label="Payables" value={`₹ ${inr(d.payables.total, 0)}`} sub={`overdue ₹ ${inr(d.payables.overdue, 0)} · ${d.payables.n} bills`} />
        <Stat label="Items tracked" value={num(d.stock.items)} />
        <Stat label="Tally outbox" value={d.outbox.find((o: any) => o.status === 'pending')?.n ?? 0} sub={<Link className="text-indigo-600" to="/tally">{d.outbox.map((o: any) => `${o.n} ${o.status}`).join(' · ') || 'nothing queued'}</Link>} tone={d.outbox.some((o: any) => o.status === 'failed' || o.status === 'dead') ? 'bad' : undefined} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Sales vs purchases by month (net of tax, ₹)"><ColumnChart a="Sales" b="Purchases" data={d.monthly.map((m: any) => ({ label: m.month, a: Number(m.sales ?? 0), b: Number(m.purchases ?? 0) }))} /></Card>
        <Card title="Receivables ageing (₹)">
          <Bars rows={['Not due', '1-30', '31-60', '61-90', '90+'].map((b) => { const r = d.ageing.find((x: any) => x.bucket === b); return { label: b === 'Not due' ? b : `${b} days`, value: Number(r?.amount ?? 0), sub: r ? `(${r.n})` : '' }; })} />
        </Card>
        <Card title="Sales by category (₹)"><Bars rows={d.byCategory.map((c: any) => ({ label: c.category, value: Number(c.amount), sub: `${num(c.qty)} pcs` }))} /></Card>
        <Card title="Receivable status"><div className="flex gap-2">{(['Paid', 'Open', 'Overdue'] as const).map((s) => <Badge key={s} tone={statusTone(s)}>{s}</Badge>)}</div><p className="mt-3 text-sm text-slate-600">Open the <Link className="text-indigo-600" to="/outstanding">Outstanding</Link> page for party-wise ageing and bill lists.</p></Card>
      </div>
    </div>
  );
}
