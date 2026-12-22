import { useState } from 'react';
import { api } from '../api';
import { Alert, Badge, Btn, Card, Input, Select, Table, Tabs, useAsync } from '../ui';

export default function Admin() {
  const [tab, setTab] = useState('Users');
  const users = useAsync(() => api('/api/admin/users'), []);
  const audit = useAsync(() => (tab === 'Audit log' ? api('/api/admin/audit') : Promise.resolve([])), [tab]);
  const company = useAsync(() => (tab === 'Company' ? api('/api/admin/settings') : Promise.resolve(null)), [tab]);
  const checks = useAsync(() => (tab === 'Data checks' ? api('/api/admin/validate') : Promise.resolve([])), [tab]);
  const [nu, setNu] = useState({ username: '', password: '', role: 'sales' });
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);
  const run = async (fn: () => Promise<any>, ok: string, after?: () => void) => { setErr(null); setMsg(null); try { await fn(); setMsg(ok); after?.(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Admin</h1>
      <Tabs tabs={['Users', 'Company', 'Audit log', 'Data checks']} value={tab} onChange={setTab} />
      <Alert error={err} ok={msg} />
      {tab === 'Users' && (<>
        <Card title="Users"><Table cols={[{ h: 'Username', k: 'username' }, { h: 'Role', k: 'role' }, { h: 'Status', r: (u: any) => <div className="flex gap-1"><Badge tone={u.active ? 'green' : 'red'}>{u.active ? 'active' : 'disabled'}</Badge>{u.must_change_password && <Badge tone="amber">must change password</Badge>}{u.locked_until && new Date(u.locked_until) > new Date() && <Badge tone="red">locked</Badge>}</div> },
          { h: '', r: (u: any) => (<div className="flex gap-2"><Btn small kind="ghost" onClick={() => run(() => api(`/api/admin/users/${u.id}`, { method: 'PUT', body: { active: !u.active } }), 'Updated', users.reload)}>{u.active ? 'Disable' : 'Enable'}</Btn>
            <Btn small kind="ghost" onClick={() => { const p = prompt(`New temporary password for ${u.username} (10+ characters, letters and numbers). They must change it at next login.`); if (p) run(() => api(`/api/admin/users/${u.id}`, { method: 'PUT', body: { password: p } }), 'Password changed'); }}>Set password</Btn></div>) }]} rows={users.data ?? []} /></Card>
        <Card title="Add user"><div className="grid items-end gap-3 md:grid-cols-4"><Input label="Username" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /><Input label="Temporary password (10+, letters+numbers)" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
          <Select label="Role" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })} options={['admin', 'store', 'sales', 'accounts']} /><Btn onClick={() => run(() => api('/api/admin/users', { body: nu }), 'User created', () => { setNu({ username: '', password: '', role: 'sales' }); users.reload(); })}>Create</Btn></div>
          <p className="mt-3 text-xs text-slate-500">New and reset accounts must choose their own password at first login. Five wrong passwords lock an account for 15 minutes; resetting the password or re-enabling the account unlocks it.</p></Card>
      </>)}
      {tab === 'Company' && company.data && (
        <Card title="Company"><div className="grid max-w-xl gap-3">
          <Input label="Company name" defaultValue={company.data.company.name} onBlur={(e) => run(() => api('/api/admin/settings/company', { method: 'PUT', body: { name: e.target.value } }), 'Saved')} />
          <Input label="Home state code (place of supply logic)" defaultValue={company.data.company.stateCode} onBlur={(e) => run(() => api('/api/admin/settings/company', { method: 'PUT', body: { stateCode: e.target.value } }), 'Saved')} />
          <Input label="Company GSTIN" defaultValue={company.data.company.gstin} onBlur={(e) => run(() => api('/api/admin/settings/company', { method: 'PUT', body: { gstin: e.target.value } }), 'Saved')} />
        </div><p className="mt-3 text-xs text-slate-500">Changes apply to documents created from now on.</p></Card>
      )}
      {tab === 'Audit log' && <Card title="Latest 300 actions"><div className="max-h-[32rem] overflow-auto"><Table cols={[{ h: 'When', r: (r: any) => r.at.slice(0, 19).replace('T', ' ') }, { h: 'User', k: 'username' }, { h: 'Action', k: 'action' }, { h: 'Entity', r: (r: any) => `${r.entity ?? ''} ${r.entity_id ?? ''}` }]} rows={audit.data ?? []} /></div></Card>}
      {tab === 'Data checks' && (
        <Card title="Dataset integrity checks" right={<Btn small kind="danger" onClick={() => { if (confirm('Reload the demo dataset? This wipes ALL data in the IMS, including documents created here.')) run(async () => { setState('Reloading…'); await api('/api/admin/reseed', { body: { force: true } }); setState(null); checks.reload(); }, 'Dataset reloaded'); }}>Reload demo dataset</Btn>}>
          {state && <p className="text-sm text-slate-500">{state}</p>}
          <Table cols={[{ h: 'Check', k: 'name' }, { h: 'Result', r: (c: any) => <Badge tone={c.ok ? 'green' : 'red'}>{c.ok ? 'pass' : 'FAIL'}</Badge> }, { h: 'Detail', k: 'detail' }]} rows={checks.data ?? []} />
          <p className="mt-2 text-xs text-slate-500">Checks compare the database with the dataset's VALIDATION.json and reference snapshots. After you create new documents, stock and ledger totals will intentionally differ from the original snapshots.</p>
        </Card>
      )}
    </div>
  );
}
