import { useState } from 'react';
import { api, session } from '../api';
import { Alert, Badge, Btn, Card, Input, Select, Stat, Table, Tabs, num, statusTone, useAsync } from '../ui';

export default function TallySync() {
  const status = useAsync(() => api('/api/tally/status'), []);
  const [filter, setFilter] = useState('');
  const outbox = useAsync(() => api(`/api/tally/outbox${filter ? `?status=${filter}` : ''}`), [filter]);
  const [tab, setTab] = useState('Outbox');
  const log = useAsync(() => (tab === 'Log' ? api('/api/tally/log') : Promise.resolve([])), [tab]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const [recon, setRecon] = useState<any>(null);
  const role = session.user?.role ?? '';
  const canManage = ['admin', 'accounts'].includes(role);
  const c = status.data?.connection;
  const counts = Object.fromEntries((status.data?.outbox ?? []).map((o: any) => [o.status, o.n]));

  const act = async (name: string, fn: () => Promise<any>, fmt: (r: any) => string) => {
    setBusy(name); setErr(null); setMsg(null);
    try { setMsg(fmt(await fn())); } catch (e: any) { setErr(`${name}: ${e.message}`); } finally { setBusy(null); status.reload(); outbox.reload(); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Tally Sync Centre</h1><Btn kind="ghost" onClick={() => { status.reload(); outbox.reload(); }}>Refresh</Btn></div>
      <Alert error={err ?? status.error} ok={msg} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Connection" value={c ? (c.reachable ? (c.companyLoaded ? 'Connected' : 'Company not open') : 'Not reachable') : '…'} tone={c?.reachable && c?.companyLoaded ? 'good' : 'bad'} sub={c?.reachable ? `${c.url} · ${c.companies.length} open` : c?.error ?? c?.url} />
        <Stat label="Company" value={<span className="text-base">{c?.company ?? '-'}</span>} sub={`GST mode: ${status.data?.gstMode ?? '-'}`} />
        <Stat label="Queue" value={`${counts.pending ?? 0} pending`} tone={(counts.failed ?? 0) + (counts.dead ?? 0) > 0 ? 'bad' : undefined} sub={`${counts.sent ?? 0} sent · ${counts.failed ?? 0} failed · ${counts.dead ?? 0} dead`} />
        <Stat label="Last reconcile" value={status.data?.lastRecon ? (status.data.lastRecon.ok ? 'Matched' : 'Differences') : 'Never'} tone={status.data?.lastRecon ? (status.data.lastRecon.ok ? 'good' : 'warn') : undefined} sub={status.data?.lastRecon?.at?.slice(0, 16).replace('T', ' ')} />
      </div>
      {c && !c.reachable && <Alert error="TallyPrime is not answering. Open TallyPrime, load the company, and enable F1 Help › Settings › Connectivity › Client/Server (TallyPrime acts as Server, port 9000). Vouchers keep queuing meanwhile and nothing is lost." />}
      {canManage && (
        <Card title="Actions">
          <div className="flex flex-wrap gap-2">
            <Btn disabled={!!busy} onClick={() => act('Pull masters', () => api('/api/tally/pull-masters', { body: {} }), (r) => `Masters pulled: ${r.itemsCreated} new items, ${r.ledgersCreated} new ledgers (${r.itemsKnown} items and ${r.ledgersKnown} ledgers already known).`)}>{busy === 'Pull masters' ? 'Pulling…' : 'Pull masters from Tally'}</Btn>
            <Btn disabled={!!busy} kind="ghost" onClick={() => act('Pull vouchers', () => api('/api/tally/pull-vouchers', { body: {} }), (r) => `Scanned ${r.scanned} Tally vouchers: ${r.imported} new imported${Object.keys(r.byType ?? {}).length ? ' (' + Object.entries(r.byType).map(([k, n]) => `${n} ${k}`).join(', ') + ')' : ''}, ${r.alreadyKnown} already known, ${r.billsSettled} bill settlements applied${r.warnings.length ? `. Warnings: ${r.warnings.slice(0, 3).join(' | ')}` : '.'}`)}>{busy === 'Pull vouchers' ? 'Pulling�' : 'Pull vouchers entered in Tally'}</Btn>
            <Btn disabled={!!busy} kind="ghost" onClick={() => act('Push masters', () => api('/api/tally/push-masters', { body: {} }), (r) => `Pushed ${r.ledgers} ledgers and ${r.items} items to Tally${r.errors.length ? `; ${r.errors.length} errors: ${r.errors.join(' | ')}` : '.'}`)}>Push new masters</Btn>
            <Btn disabled={!!busy} kind="ghost" onClick={() => act('Sync', () => api('/api/tally/outbox/process', { body: { force: true } }), (r) => r.skipped ?? `Processed ${r.processed}: ${r.sent} sent, ${r.failed} not sent.`)}>{busy === 'Sync' ? 'Syncing…' : 'Send queued vouchers now'}</Btn>
            <Btn disabled={!!busy} kind="ghost" onClick={() => act('Reconcile', async () => { const r = await api('/api/tally/reconcile'); setRecon(r); return r; }, (r) => `Reconciled ${r.summary.stockItems} items and ${r.summary.parties} parties: ${r.summary.stockMismatches} stock and ${r.summary.partyMismatches} party differences.`)}>{busy === 'Reconcile' ? 'Comparing…' : 'Reconcile with Tally'}</Btn>
          </div>
        </Card>
      )}
      {recon && (
        <Card title="Reconciliation result" right={<span className="text-xs text-slate-500">{recon.summary.period.from} to {recon.summary.period.to}</span>}>
          <div className="grid gap-4 lg:grid-cols-2">
            <div><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Stock differences ({recon.summary.stockMismatches})</h4><Table cols={[{ h: 'Item', k: 'name' }, { h: 'IMS', right: true, r: (r: any) => num(r.ims, 3) }, { h: 'Tally', right: true, r: (r: any) => (r.tally === null ? 'missing' : num(r.tally, 3)) }, { h: 'Diff', right: true, r: (r: any) => (r.diff === null ? '-' : num(r.diff, 3)) }]} rows={recon.stockMismatches} empty="All stock matches" /></div>
            <div><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Party balance differences ({recon.summary.partyMismatches})</h4><Table cols={[{ h: 'Party', k: 'name' }, { h: 'IMS', right: true, r: (r: any) => num(r.ims, 2) }, { h: 'Tally', right: true, r: (r: any) => (r.tally === null ? 'missing' : num(r.tally, 2)) }, { h: 'Diff', right: true, r: (r: any) => (r.diff === null ? '-' : num(r.diff, 2)) }]} rows={recon.partyMismatches} empty="All balances match" /></div>
          </div>
        </Card>
      )}
      <Tabs tabs={['Outbox', 'Log', ...(role === 'admin' ? ['Settings'] : [])]} value={tab} onChange={setTab} />
      {tab === 'Outbox' && (
        <Card title="Vouchers queued for Tally" right={<select className="rounded border border-slate-300 px-2 py-1 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All</option>{['pending', 'sent', 'failed', 'dead'].map((s) => <option key={s}>{s}</option>)}</select>}>
          <Table cols={[{ h: 'Voucher', k: 'voucher_id' }, { h: 'Type', r: (r: any) => (r.action === 'delete' ? <span className="text-amber-700">Delete in Tally · {r.voucher_type}</span> : r.voucher_type) }, { h: 'Date', k: 'date' }, { h: 'Party', k: 'party_name' }, { h: 'Status', r: (r: any) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { h: 'Tries', right: true, r: (r: any) => r.attempts },
            { h: 'Last message', r: (r: any) => <span className="text-xs text-red-600">{r.last_error ?? ''}</span> }, { h: '', r: (r: any) => (canManage && !['sent', 'cancelled'].includes(r.status) ? <Btn small kind="ghost" onClick={() => act('Retry', () => api(`/api/tally/outbox/${r.id}/retry`, { body: {} }), (x) => (x.sent ? `${r.voucher_id} sent` : `${r.voucher_id} still not accepted`))}>Retry</Btn> : null) }]} rows={outbox.data ?? []} empty="Nothing queued" />
        </Card>
      )}
      {tab === 'Log' && <Card title="Sync log"><div className="max-h-96 overflow-auto"><Table cols={[{ h: 'When', r: (r: any) => r.at.slice(0, 19).replace('T', ' ') }, { h: 'Kind', k: 'kind' }, { h: 'OK', r: (r: any) => <Badge tone={r.ok ? 'green' : 'red'}>{r.ok ? 'ok' : 'error'}</Badge> }, { h: 'Message', k: 'message' }]} rows={log.data ?? []} /></div></Card>}
      {tab === 'Settings' && <TallySettings onSaved={status.reload} />}
    </div>
  );
}

function TallySettings({ onSaved }: { onSaved: () => void }) {
  const s = useAsync(() => api('/api/admin/settings'), []);
  const [f, setF] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const t = f ?? s.data?.tally;
  if (!t) return null;
  const set = (k: string) => (e: any) => setF({ ...t, [k]: e.target.value });
  const save = async () => { try { await api('/api/admin/settings/tally', { method: 'PUT', body: t }); setMsg('Saved'); onSaved(); } catch (e: any) { setErr(e.message); } };
  return (
    <Card title="Tally connection and ledger names">
      <Alert error={err} ok={msg} />
      <p className="mb-3 text-xs text-slate-500">Ledger names must exist in the Tally company. Use "demo" tax mode for the demo company (single Demo Output/Input Tax ledgers) and "gst" for a GST-enabled company (CGST/SGST/IGST ledgers).</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Input label="Tally URL" value={t.url ?? ''} placeholder="http://localhost:9000" onChange={set('url')} />
        <Input label="Company name in Tally" value={t.company ?? ''} placeholder="(default from .env)" onChange={set('company')} />
        <Select label="Tax mode" value={t.gstMode} onChange={set('gstMode')} options={['demo', 'gst']} />
        {['salesLedger', 'purchaseLedger', 'salesReturnLedger', 'purchaseReturnLedger', 'outputTaxLedger', 'inputTaxLedger', 'outputCgst', 'outputSgst', 'outputIgst', 'inputCgst', 'inputSgst', 'inputIgst', 'godown'].map((k) => <Input key={k} label={k} value={t[k] ?? ''} onChange={set(k)} />)}
      </div>
      <div className="mt-4 flex justify-end"><Btn onClick={save}>Save settings</Btn></div>
    </Card>
  );
}
