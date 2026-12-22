export class ApiError extends Error { constructor(msg: string, public status: number, public detail?: any) { super(msg); } }

export const session = {
  get token() { return localStorage.getItem('token'); },
  get user(): { username: string; role: string; mustChangePassword?: boolean } | null { const u = localStorage.getItem('user'); return u ? JSON.parse(u) : null; },
  set(token: string, user: unknown) { localStorage.setItem('token', token); localStorage.setItem('user', JSON.stringify(user)); },
  clear() { localStorage.removeItem('token'); localStorage.removeItem('user'); },
};

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(path, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (r.status === 401 && !path.includes('/auth/login')) { session.clear(); location.href = '/login'; throw new ApiError('Session expired', 401); }
  const text = await r.text();
  if (r.status === 403 && text.includes('PASSWORD_CHANGE_REQUIRED')) { location.href = '/change-password'; throw new ApiError('Password change required', 403); }
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (r.ok && (opts.method ?? (opts.body ? 'POST' : 'GET')) !== 'GET') window.dispatchEvent(new Event('ims:changed'));   // every screen refreshes after any save
  if (!r.ok) throw new ApiError(data?.issues ? `${data.error}: ${data.issues.join('; ')}` : (data?.error ?? `HTTP ${r.status}`) + (data?.requestId ? ` (ref ${data.requestId})` : ''), r.status, data?.detail);
  return data as T;
}

export async function download(path: string, filename: string) {
  const r = await fetch(path, { headers: session.token ? { Authorization: `Bearer ${session.token}` } : {} });
  if (!r.ok) throw new ApiError('Export failed', r.status);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString(); return s ? `?${s}` : '';
};
