import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { getSetting } from '../services/common.js';

export class TallyUnreachable extends Error {}

export function decodeTally(buf: ArrayBuffer): string {
  const b = Buffer.from(buf);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  return b.toString('utf8').replace(/^\uFEFF/, '');
}

export async function tallyConfig() {
  const s = await getSetting<any>(pool, 'tally');
  return { url: (s.url as string) || config.tallyUrl, company: (s.company as string) || config.tallyCompany, cfg: s };
}

export async function tallyPost(xml: string, url?: string, timeoutMs = 20000): Promise<string> {
  const target = url ?? (await tallyConfig()).url;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, body: xml, signal: ac.signal });
    return decodeTally(await r.arrayBuffer());
  } catch (e: any) {
    throw new TallyUnreachable(e?.name === 'AbortError' ? `Tally did not answer within ${timeoutMs / 1000}s` : `Cannot reach Tally at ${target} (${e?.cause?.code ?? e?.message ?? 'error'})`);
  } finally { clearTimeout(t); }
}

export async function logTally(kind: string, ok: boolean, message: string) {
  await pool.query(`insert into tally_log(kind, ok, message) values ($1,$2,$3)`, [kind, ok, message.slice(0, 2000)]);
}
