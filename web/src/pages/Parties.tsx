import { useState } from 'react';
import { api, qs, session } from '../api';
import { Alert, Btn, Card, Input, Modal, Pager, Select, Table, Tabs, inr, useAsync, useDebounced } from '../ui';

function PartyForm({ meta, role, party, onClose, onDone }: { meta: any; role: string; party?: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>({ name: party?.name ?? '', gstin: party?.gstin ?? '', stateCode: party?.state_code ?? '27', creditDays: party?.credit_days ?? 30, email: party?.email ?? '', phone: party?.phone ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const [gst, setGst] = useState<string | null>(null);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  const check = async () => {
    const r = await api('/api/gst/validate-gstin', { body: { gstin: f.gstin } });
    setGst(r.valid ? `Valid GSTIN · state ${r.stateCode}` : `Invalid: ${r.reason}`);
    if (r.valid) setF({ ...f, stateCode: r.stateCode });
  };
  const save = async () => {
    try {
      const b: any = { creditDays: f.creditDays, stateCode: f.stateCode };
      if (f.gstin) b.gstin = f.gstin; if (f.email) b.email = f.email; if (f.phone) b.phone = f.phone;
      if (party) await api(`/api/parties/${party.ledger_id}`, { method: 'PUT', body: b });
      else await api('/api/parties', { body: { ...b, name: f.name, role } });
      onDone();
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <Modal title={party ? `Edit ${party.name}` : `New ${role.toLowerCase()}`} onClose={onClose}>
      <Alert error={err} /><Alert ok={gst?.startsWith('Valid') ? gst : null} error={gst?.startsWith('Invalid') ? gst : null} />
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2"><Input label="Name (must match the Tally ledger name)" value={f.name} onChange={set('name')} disabled={!!party} /></div>
        <div className="col-span-2 flex items-end gap-2"><div className="flex-1"><Input label="GSTIN" value={f.gstin} onChange={set('gstin')} /></div><Btn kind="ghost" onClick={check} disabled={!f.gstin}>Validate</Btn></div>
        <Select label="State (place of supply)" value={f.stateCode} onChange={set('stateCode')} options={Object.entries(meta.states).map(([k, v]) => ({ value: k, label: `${k} · ${v}` }))} />
        <Input label="Credit days" type="number" value={f.creditDays} onChange={set('creditDays')} />
        <Input label="Email" value={f.email} onChange={set('email')} /><Input label="Phone" value={f.phone} onChange={set('phone')} />
      </div>
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Cancel</Btn><Btn onClick={save}>Save</Btn></div>
    </Modal>
  );
}

export default function Parties() {
  const [role, setRole] = useState('Customer');
  const [q, setQ] = useState(''); const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ party?: any } | null>(null);
  const dq = useDebounced(q);
  const meta = useAsync(() => api('/api/meta'), []);
  const list = useAsync(() => api(`/api/parties${qs({ role, q: dq, page, pageSize: 50 })}`), [role, dq, page]);
  const canEdit = ['admin', 'sales', 'store', 'accounts'].includes(session.user?.role ?? '');
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-xl font-semibold">Parties</h1>{canEdit && <Btn onClick={() => setForm({})}>New {role.toLowerCase()}</Btn>}</div>
      <Tabs tabs={['Customer', 'Supplier']} value={role} onChange={(t) => { setRole(t); setPage(1); }} />
      <Card>
        <div className="mb-3 max-w-xs"><Input placeholder="Search by name" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <Alert error={list.error} />
        <Table onRow={(r: any) => canEdit && setForm({ party: r })} cols={[
          { h: 'Code', k: 'ledger_id' }, { h: 'Name', k: 'name' }, { h: 'State', r: (r: any) => (r.state_code ? `${r.state_code} · ${meta.data?.states?.[r.state_code] ?? ''}` : '-') },
          { h: 'GSTIN', r: (r: any) => r.gstin || <span className="text-amber-600">missing</span> }, { h: 'Credit days', right: true, r: (r: any) => r.credit_days ?? '-' },
          { h: 'Outstanding', right: true, r: (r: any) => inr(r.outstanding) },
        ]} rows={list.data?.rows ?? []} />
        {list.data && <Pager page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </Card>
      {form && meta.data && <PartyForm meta={meta.data} role={role} party={form.party} onClose={() => setForm(null)} onDone={() => { setForm(null); list.reload(); }} />}
    </div>
  );
}
