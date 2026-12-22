import { useState } from 'react';
import { api, qs, download } from '../api';
import { Alert, Bars, Btn, Card, Input, Select, Table, Tabs, inr, num, useAsync } from '../ui';

export default function Reports() {
  const [tab, setTab] = useState('Sales analysis');
  const [by, setBy] = useState('category');
  const [from, setFrom] = useState('2025-04-01'); const [to, setTo] = useState('2025-09-30');
  const sales = useAsync(() => (tab === 'Sales analysis' ? api(`/api/reports/sales-analysis${qs({ by, from, to })}`) : Promise.resolve([])), [tab, by, from, to]);
  const low = useAsync(() => (tab === 'Low stock' ? api('/api/reports/low-stock') : Promise.resolve([])), [tab]);
  const slow = useAsync(() => (tab === 'Slow movers' ? api('/api/reports/slow-movers?days=90') : Promise.resolve([])), [tab]);
  const stock = useAsync(() => (tab === 'Stock by category' ? api('/api/stock/summary') : Promise.resolve([])), [tab]);
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Reports</h1>
      <Tabs tabs={['Sales analysis', 'Stock by category', 'Low stock', 'Slow movers']} value={tab} onChange={setTab} />
      {tab === 'Sales analysis' && (
        <Card title="Net sales (sales less credit notes)" right={<Btn small kind="ghost" onClick={() => download(`/api/export/sales-register.xlsx${qs({ from, to })}`, 'sales-register.xlsx')}>Export register</Btn>}>
          <div className="mb-4 grid max-w-2xl grid-cols-3 gap-3"><Select label="Group by" value={by} onChange={(e) => setBy(e.target.value)} options={['category', 'style', 'size', 'colour']} /><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <Alert error={sales.error} />
          <Bars rows={(sales.data ?? []).map((r: any) => ({ label: r.key, value: Number(r.amount), sub: `${num(r.qty)} pcs` }))} />
        </Card>
      )}
      {tab === 'Stock by category' && <Card title="Stock position"><Table cols={[{ h: 'Category', k: 'category' }, { h: 'Items', right: true, r: (r: any) => r.items }, { h: 'Quantity', right: true, r: (r: any) => num(r.qty, 1) }, { h: 'Value ₹', right: true, r: (r: any) => inr(r.value, 0) }, { h: 'Low-stock items', right: true, r: (r: any) => r.low }]} rows={stock.data ?? []} /></Card>}
      {tab === 'Low stock' && <Card title="Items at or below reorder level"><Table cols={[{ h: 'Code', k: 'item_id' }, { h: 'Item', k: 'name' }, { h: 'Category', k: 'category' }, { h: 'In stock', right: true, r: (r: any) => `${num(r.closing_qty, 1)} ${r.unit}` }, { h: 'Reorder at', right: true, r: (r: any) => num(r.reorder_level) }]} rows={low.data ?? []} empty="Nothing is below its reorder level" /></Card>}
      {tab === 'Slow movers' && <Card title="Finished goods with no sale in 90 days"><Table cols={[{ h: 'Item', k: 'name' }, { h: 'Category', k: 'category' }, { h: 'In stock', right: true, r: (r: any) => num(r.closing_qty) }, { h: 'Value ₹', right: true, r: (r: any) => inr(r.value, 0) }, { h: 'Last sale', r: (r: any) => r.last_sale ?? 'never' }]} rows={slow.data ?? []} empty="No slow movers" /></Card>}
    </div>
  );
}
