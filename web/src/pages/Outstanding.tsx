import { useState } from 'react';
import { api, qs, download } from '../api';
import { Alert, Badge, Btn, Card, Pager, Table, Tabs, inr, statusTone, useAsync } from '../ui';

export default function Outstanding() {
  const [kind, setKind] = useState('Receivable');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const ageing = useAsync(() => api(`/api/reports/ageing?kind=${kind}`), [kind]);
  const bills = useAsync(() => api(`/api/outstanding${qs({ kind, status, page, pageSize: 50 })}`), [kind, status, page]);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Outstanding</h1><Btn kind="ghost" onClick={() => download('/api/export/outstanding.xlsx', 'outstanding.xlsx')}>Export Excel</Btn></div>
      <Tabs tabs={['Receivable', 'Payable']} value={kind} onChange={(k) => { setKind(k); setPage(1); }} />
      <Card title={`${kind === 'Receivable' ? 'Customer' : 'Supplier'} ageing (₹)`}>
        <Alert error={ageing.error} />
        <div className="max-h-96 overflow-auto"><Table cols={[{ h: 'Party', k: 'party_name' }, { h: 'Not due', right: true, r: (r: any) => inr(r.not_due, 0) }, { h: '1-30', right: true, r: (r: any) => inr(r.d30, 0) },
          { h: '31-60', right: true, r: (r: any) => inr(r.d60, 0) }, { h: '61-90', right: true, r: (r: any) => inr(r.d90, 0) }, { h: '90+', right: true, r: (r: any) => inr(r.d90plus, 0) }, { h: 'Total', right: true, r: (r: any) => <b>{inr(r.total, 0)}</b> }]} rows={ageing.data ?? []} /></div>
      </Card>
      <Card title="Open bills" right={<select className="rounded border border-slate-300 px-2 py-1 text-xs" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All open</option><option value="Overdue">Overdue</option><option value="Open">Not yet due</option></select>}>
        <Alert error={bills.error} />
        <Table cols={[{ h: 'Bill', k: 'bill_reference' }, { h: 'Party', k: 'party_name' }, { h: 'Invoice date', k: 'invoice_date' }, { h: 'Due', k: 'due_date' },
          { h: 'Original', right: true, r: (r: any) => inr(r.original_total) }, { h: 'Remaining', right: true, r: (r: any) => inr(r.remaining) },
          { h: 'Status', r: (r: any) => <><Badge tone={statusTone(r.status)}>{r.status}</Badge>{r.days_overdue > 0 && <span className="ml-1 text-xs text-slate-500">{r.days_overdue}d</span>}</> }]} rows={bills.data?.rows ?? []} />
        {bills.data && <Pager page={page} pageSize={bills.data.pageSize} total={bills.data.total} onPage={setPage} />}
        {bills.data && <p className="mt-2 text-xs text-slate-500">Total remaining: ₹ {inr(bills.data.amount)}. Receipts and payments are entered in Tally; they appear here after the dataset or a Tally sync updates bill balances.</p>}
      </Card>
    </div>
  );
}
