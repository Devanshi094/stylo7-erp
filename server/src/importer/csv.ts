import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';

export type Row = Record<string, string>;
export function readCsv(dir: string, file: string): Row[] {
  const p = path.join(dir, 'CSV', file);
  return parse(fs.readFileSync(p), { columns: true, skip_empty_lines: true, bom: true, trim: false }) as Row[];
}
export const nz = (v: string | undefined) => (v === undefined || v === '' ? null : v);
export const num = (v: string | undefined) => (v === undefined || v === '' ? 0 : Number(v));
export const numOrNull = (v: string | undefined) => (v === undefined || v === '' ? null : Number(v));
