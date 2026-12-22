import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const inr = (n: number | string | null | undefined, dp = 2) => (n === null || n === undefined || n === '' ? '-' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
export const num = (n: number | string | null | undefined, dp = 0) => inr(n, dp);
export const today = () => new Date().toISOString().slice(0, 10);

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const run = useCallback(() => {
    const my = ++seq.current;
    setLoading(true);
    fn().then((d) => { if (my === seq.current) { setData(d); setError(null); } })
      .catch((e) => { if (my === seq.current) setError(e.message ?? String(e)); })
      .finally(() => { if (my === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  // any save anywhere (or the 30 s heartbeat) re-reads this screen, so every page shows the same, current numbers
  useEffect(() => { let t: any; const h = () => { clearTimeout(t); t = setTimeout(run, 250); }; window.addEventListener('ims:changed', h); return () => { clearTimeout(t); window.removeEventListener('ims:changed', h); }; }, [run]);
  return { data, error, loading, reload: run, setData };
}

export function Card({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
      {(title || right) && <header className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5"><h3 className="text-sm font-semibold text-slate-700">{title}</h3><div className="flex gap-2">{right}</div></header>}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'bad' | 'good' | 'warn' }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cx('mt-1 text-2xl font-semibold', tone === 'bad' && 'text-red-600', tone === 'good' && 'text-emerald-600', tone === 'warn' && 'text-amber-600')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Btn({ children, onClick, kind = 'primary', disabled, type = 'button', small }: { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'ghost' | 'danger'; disabled?: boolean; type?: 'button' | 'submit'; small?: boolean }) {
  return (
    <button type={type} disabled={disabled} onClick={onClick}
      className={cx('rounded-md font-medium transition disabled:opacity-50', small ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm',
        kind === 'primary' && 'bg-indigo-600 text-white hover:bg-indigo-700', kind === 'ghost' && 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50', kind === 'danger' && 'bg-red-600 text-white hover:bg-red-700')}>
      {children}
    </button>
  );
}

const field = 'w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500';
export function Input(p: React.InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  const { label, className, ...rest } = p;
  return <label className="block text-xs font-medium text-slate-600">{label}<input {...rest} className={cx(field, label && 'mt-1', className)} /></label>;
}
export function Select(p: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string; options: (string | { value: string; label: string })[]; blank?: string }) {
  const { label, options, blank, className, ...rest } = p;
  return (
    <label className="block text-xs font-medium text-slate-600">{label}
      <select {...rest} className={cx(field, label && 'mt-1', className)}>
        {blank !== undefined && <option value="">{blank}</option>}
        {options.map((o) => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const t = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-100 text-emerald-700', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', blue: 'bg-sky-100 text-sky-700' }[tone];
  return <span className={cx('inline-block rounded-full px-2 py-0.5 text-xs font-medium', t)}>{children}</span>;
}
export const statusTone = (s?: string | null) => (s === 'sent' || s === 'Paid' || s === 'posted' || s === 'completed' ? 'green' : s === 'failed' || s === 'dead' || s === 'Overdue' || s === 'cancelled' ? 'red' : s === 'pending' || s === 'sending' || s === 'Open' || s === 'planned' ? 'amber' : 'slate') as 'slate' | 'green' | 'red' | 'amber';

export interface Col<T> { h: string; k?: keyof T & string; r?: (row: T) => ReactNode; right?: boolean; w?: string }
export function Table<T extends Record<string, any>>({ cols, rows, onRow, empty = 'No records' }: { cols: Col<T>[]; rows: T[]; onRow?: (r: T) => void; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-slate-200">{cols.map((c) => <th key={c.h} className={cx('px-2 py-2', c.right && '!text-right', c.w)}>{c.h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={cx('border-b border-slate-100', onRow && 'cursor-pointer hover:bg-indigo-50/40')}>
              {cols.map((c) => <td key={c.h} className={cx('px-2 py-1.5', c.right && 'text-right tabular-nums')}>{c.r ? c.r(r) : String(r[c.k as string] ?? '')}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={cols.length} className="px-2 py-6 text-center text-slate-400">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
      <span>{num(total)} records</span>
      <div className="flex items-center gap-2">
        <Btn kind="ghost" small disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Btn>
        <span>Page {page} / {pages}</span>
        <Btn kind="ghost" small disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Btn>
      </div>
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-12" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('w-full rounded-xl bg-white shadow-xl', wide ? 'max-w-5xl' : 'max-w-xl')}>
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3"><h2 className="font-semibold">{title}</h2><button onClick={onClose} className="text-xl leading-none text-slate-400 hover:text-slate-700">×</button></header>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Alert({ error, ok }: { error?: string | null; ok?: string | null }) {
  if (!error && !ok) return null;
  return <div className={cx('mb-3 rounded-md px-3 py-2 text-sm', error ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')}>{error ?? ok}</div>;
}

export function Tabs({ tabs, value, onChange }: { tabs: string[]; value: string; onChange: (t: string) => void }) {
  return <div className="mb-4 flex gap-1 border-b border-slate-200">{tabs.map((t) => <button key={t} onClick={() => onChange(t)} className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', value === t ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{t}</button>)}</div>;
}

/** Horizontal bar list: simple, dependency-free chart. */
export function Bars({ rows, fmt = (n: number) => inr(n, 0) }: { rows: { label: string; value: number; sub?: string }[]; fmt?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 text-xs">
          <div className="w-24 shrink-0 truncate text-slate-600" title={r.label}>{r.label}</div>
          <div className="h-4 flex-1 rounded bg-slate-100"><div className="h-4 rounded bg-indigo-500" style={{ width: `${(Math.abs(r.value) / max) * 100}%` }} /></div>
          <div className="w-28 shrink-0 text-right tabular-nums">{fmt(r.value)}{r.sub && <span className="ml-1 text-slate-400">{r.sub}</span>}</div>
        </div>
      ))}
    </div>
  );
}

/** Grouped columns (two series) for month-wise charts. */
export function ColumnChart({ data, a, b }: { data: { label: string; a: number; b: number }[]; a: string; b: string }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));
  return (
    <div>
      <div className="flex h-44 items-end gap-3">
        {data.map((d) => (
          <div key={d.label} className="flex flex-1 flex-col items-center gap-1">
            <div className="flex h-36 w-full items-end justify-center gap-1">
              <div className="w-1/2 rounded-t bg-indigo-500" style={{ height: `${(d.a / max) * 100}%` }} title={`${a}: ${inr(d.a, 0)}`} />
              <div className="w-1/2 rounded-t bg-amber-400" style={{ height: `${(d.b / max) * 100}%` }} title={`${b}: ${inr(d.b, 0)}`} />
            </div>
            <div className="text-[11px] text-slate-500">{d.label}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-4 text-xs text-slate-500"><span><i className="mr-1 inline-block h-2 w-2 rounded bg-indigo-500" />{a}</span><span><i className="mr-1 inline-block h-2 w-2 rounded bg-amber-400" />{b}</span></div>
    </div>
  );
}

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/** Item picker with server-side search. */
export function ItemPicker({ onPick, api, placeholder = 'Search item name or code…' }: { onPick: (it: any) => void; api: (q: string) => Promise<any>; placeholder?: string }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => { if (dq.length < 2) { setRows([]); return; } api(dq).then((r) => setRows(r.rows ?? [])).catch(() => setRows([])); }, [dq]);
  return (
    <div className="relative">
      <input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} />
      {rows.length > 0 && (
        <div className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {rows.map((r) => (
            <button key={r.item_id} type="button" className="flex w-full justify-between px-3 py-1.5 text-left text-sm hover:bg-indigo-50" onClick={() => { onPick(r); setQ(''); setRows([]); }}>
              <span>{r.name} <span className="text-xs text-slate-400">{r.item_id}</span></span><span className="text-xs text-slate-500">stock {num(r.closing_qty, 1)} {r.unit}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Catches a crash in one screen so the rest of the app stays usable. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="mx-auto mt-16 max-w-md rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        <div className="mb-1 text-base font-semibold">This screen hit a problem</div>
        <p>Nothing you saved was lost. Reload the page; if it happens again tell your administrator what you were doing.</p>
        <p className="mt-2 text-xs text-red-600">{this.state.err.message}</p>
        <div className="mt-4"><Btn onClick={() => location.reload()}>Reload</Btn></div>
      </div>
    );
  }
}

/** Replaces the browser's confirm(): says exactly what will happen, optionally asks for a reason. */
export function ConfirmModal({ title, children, confirmLabel, danger, askReason, onConfirm, onClose }: { title: string; children: ReactNode; confirmLabel: string; danger?: boolean; askReason?: boolean; onConfirm: (reason: string) => Promise<void> | void; onClose: () => void }) {
  const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { await onConfirm(reason.trim()); } catch (e: any) { setErr(e.message); setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose}>
      <Alert error={err} />
      <div className="space-y-3 text-sm text-slate-700">{children}</div>
      {askReason && <div className="mt-3"><Input label="Reason (kept in the history)" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></div>}
      <div className="mt-5 flex justify-end gap-2"><Btn kind="ghost" onClick={onClose}>Go back</Btn><Btn kind={danger ? 'danger' : 'primary'} disabled={busy || (askReason && reason.trim().length < 3)} onClick={go}>{busy ? 'Working…' : confirmLabel}</Btn></div>
    </Modal>
  );
}

export const MOVEMENT_LABEL: Record<string, string> = {
  OPENING: 'Opening stock', SALE: 'Sale', PURCHASE: 'Purchase', SALES_RETURN: 'Sales return', PURCHASE_RETURN: 'Purchase return', JOB_WORK_ISSUE: 'Sent to job work',
  STOCK_JOURNAL_IN: 'Production in', STOCK_JOURNAL_OUT: 'Production used', ADJUSTMENT_IN: 'Adjustment (+)', ADJUSTMENT_OUT: 'Adjustment (−)', REVERSAL: 'Cancelled (reversal)',
};

/** The free (educational) TallyPrime only accepts the 1st, 2nd and last-day-31 dates; warn before a document is queued that Tally would refuse. */
export function TallyDateWarning({ date }: { date: string }) {
  const day = date.slice(8, 10);
  if (!date || ['01', '02', '31'].includes(day)) return null;
  return <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-800">Heads up: the free version of Tally only accepts the 1st, 2nd and 31st of a month. It will be saved here, but Tally will refuse it (it will show as <b>failed</b> in Tally Sync) until you use one of those dates or Tally is licensed.</p>;
}
