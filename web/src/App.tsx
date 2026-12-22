import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, session } from './api';
import { Alert, Badge, Btn, ErrorBoundary, Input, cx, useAsync } from './ui';
import Dashboard from './pages/Dashboard';
import Items from './pages/Items';
import Parties from './pages/Parties';
import Documents from './pages/Documents';
import Outstanding from './pages/Outstanding';
import Production from './pages/Production';
import Gst from './pages/Gst';
import TallySync from './pages/TallySync';
import Reports from './pages/Reports';
import Admin from './pages/Admin';
import StockHistory from './pages/StockHistory';

function Login() {
  const nav = useNavigate();
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState<string | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    try { const r = await api('/api/auth/login', { body: { username: u, password: p } }); session.set(r.token, r.user); nav(r.user.mustChangePassword ? '/change-password' : '/'); }
    catch (x: any) { setErr(x.message); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center">
      <form onSubmit={go} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div><div className="text-2xl font-bold text-indigo-700">Stylo7 IMS</div><div className="text-sm text-slate-500">Inventory management with Tally sync</div></div>
        <Alert error={err} />
        <Input label="Username" value={u} onChange={(e) => setU(e.target.value)} autoFocus />
        <Input label="Password" type="password" value={p} onChange={(e) => setP(e.target.value)} />
        <Btn type="submit">Sign in</Btn>
      </form>
    </div>
  );
}

function ChangePassword() {
  const nav = useNavigate();
  const forced = !!session.user?.mustChangePassword;
  const [cur, setCur] = useState(''); const [n1, setN1] = useState(''); const [n2, setN2] = useState(''); const [err, setErr] = useState<string | null>(null);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (n1 !== n2) { setErr('The new passwords do not match'); return; }
    try { const r = await api('/api/auth/change-password', { body: { currentPassword: cur, newPassword: n1 } }); session.set(r.token, r.user); nav('/'); }
    catch (x: any) { setErr(x.message); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center">
      <form onSubmit={go} className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div><div className="text-xl font-bold text-indigo-700">Change password</div>
          <div className="text-sm text-slate-500">{forced ? 'You must choose a new password before continuing.' : `Signed in as ${session.user?.username}.`}</div></div>
        <Alert error={err} />
        <Input label="Current password" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />
        <Input label="New password" type="password" value={n1} onChange={(e) => setN1(e.target.value)} />
        <Input label="Repeat new password" type="password" value={n2} onChange={(e) => setN2(e.target.value)} />
        <p className="text-xs text-slate-500">At least 10 characters with letters and numbers; not a common password.</p>
        <div className="flex gap-2"><Btn type="submit">Change password</Btn>{!forced && <Btn kind="ghost" onClick={() => nav('/')}>Cancel</Btn>}</div>
      </form>
    </div>
  );
}

const NAV: { to: string; label: string; roles?: string[]; group?: string }[] = [
  { to: '/', label: 'Dashboard' },
  { to: '/items', label: 'Items & Stock', group: 'Stock' },
  { to: '/stock-history', label: 'Stock history' },
  { to: '/production', label: 'Production & Job work' },
  { to: '/sales', label: 'Sales', group: 'Trade' },
  { to: '/purchases', label: 'Purchases' },
  { to: '/parties', label: 'Parties' },
  { to: '/outstanding', label: 'Outstanding' },
  { to: '/gst', label: 'GST', group: 'Accounts' },
  { to: '/tally', label: 'Tally Sync' },
  { to: '/reports', label: 'Reports' },
  { to: '/admin', label: 'Admin', roles: ['admin'] },
];

/** Always-visible Tally health: factory staff see at a glance whether their entries are reaching Tally. */
function TallyChip() {
  const st = useAsync(() => api('/api/tally/status'), []);
  useEffect(() => { const t = setInterval(st.reload, 30000); return () => clearInterval(t); }, [st.reload]);
  const d = st.data; const nav = useNavigate();
  const waiting = (d?.outbox ?? []).filter((o: any) => ['pending', 'sending'].includes(o.status)).reduce((s: number, o: any) => s + o.n, 0);
  const bad = (d?.outbox ?? []).filter((o: any) => ['failed', 'dead'].includes(o.status)).reduce((s: number, o: any) => s + o.n, 0);
  const tone = st.error ? 'red' : !d ? 'slate' : !d.connection?.companyLoaded ? 'red' : bad ? 'red' : waiting ? 'amber' : 'green';
  const text = st.error ? 'Cannot check Tally' : !d ? 'Tally: checking…' : !d.connection?.companyLoaded ? (d.connection?.reachable ? 'Tally is open but the company is not loaded' : 'Tally is not reachable') : bad ? `${bad} entr${bad > 1 ? 'ies' : 'y'} failed to reach Tally` : waiting ? `${waiting} waiting for Tally` : 'Tally in sync';
  return <button onClick={() => nav('/tally')} title="Open Tally Sync"><Badge tone={tone as any}>{text}</Badge></button>;
}

function Shell() {
  const nav = useNavigate();
  useEffect(() => { const t = setInterval(() => window.dispatchEvent(new Event('ims:changed')), 30000); return () => clearInterval(t); }, []);
  const user = session.user!;
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-52 shrink-0 flex-col bg-slate-900 text-slate-300">
        <div className="px-5 py-5 text-lg font-bold text-white">Stylo7 <span className="text-indigo-400">IMS</span></div>
        <nav className="flex-1 space-y-0.5 px-2">
          {NAV.filter((n) => !n.roles || n.roles.includes(user.role)).map((n) => (<div key={n.to}>
            {n.group && <div className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{n.group}</div>}
            <NavLink to={n.to} end={n.to === '/'} className={({ isActive }) => cx('block rounded-md px-3 py-2 text-sm', isActive ? 'bg-indigo-600 text-white' : 'hover:bg-slate-800')}>{n.label}</NavLink></div>
          ))}
        </nav>
        <div className="border-t border-slate-800 p-4 text-xs">
          <div className="text-slate-400">Signed in as</div><div className="font-medium text-white">{user.username} <span className="text-slate-400">({user.role})</span></div>
          <div className="mt-2 flex gap-3"><button className="text-indigo-300 hover:text-white" onClick={() => nav('/change-password')}>Change password</button>
            <button className="text-indigo-300 hover:text-white" onClick={() => { session.clear(); nav('/login'); }}>Sign out</button></div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6">
        <div className="mb-4 flex justify-end"><TallyChip /></div>
        <ErrorBoundary key={useLocation().pathname}><Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/items" element={<Items />} />
          <Route path="/stock-history" element={<StockHistory />} />
          <Route path="/sales" element={<Documents group="sales" />} />
          <Route path="/purchases" element={<Documents group="purchases" />} />
          <Route path="/parties" element={<Parties />} />
          <Route path="/outstanding" element={<Outstanding />} />
          <Route path="/production" element={<Production />} />
          <Route path="/gst" element={<Gst />} />
          <Route path="/tally" element={<TallySync />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/admin" element={user.role === 'admin' ? <Admin /> : <Navigate to="/" />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes></ErrorBoundary>
      </main>
    </div>
  );
}

// re-evaluated on every navigation (useLocation subscribes to the router), so signing in redirects correctly
function Protected() {
  useLocation();
  if (!session.token) return <Navigate to="/login" replace />;
  if (session.user?.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Shell />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={session.token ? <ChangePassword /> : <Navigate to="/login" replace />} />
      <Route path="/*" element={<Protected />} />
    </Routes>
  );
}
