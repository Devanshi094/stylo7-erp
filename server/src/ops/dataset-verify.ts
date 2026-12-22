/**
 * Verifies the working mock dataset against the read-only pristine copy (D:\STYL07\_pristine) by SHA-256.
 *   npm run dataset:verify            -> exit 0 if identical, 1 if any file differs or is missing
 *   npm run dataset:verify -- --restore -> copies back any file that differs from the pristine copy
 * The importer only ever READS the dataset; this guards against accidental edits.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';

const PRISTINE = process.env.PRISTINE_DIR ?? 'D:/STYL07/_pristine';
const NAME = path.basename(config.datasetDir);
const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const restore = process.argv.includes('--restore');

const manifest = fs.readFileSync(path.join(PRISTINE, 'SHA256SUMS.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const [h, ...r] = l.split(/\s{2}/); return { hash: h, rel: r.join('  ') }; });
let bad = 0;
for (const m of manifest) {
  const live = path.join(config.datasetDir, m.rel);
  const ok = fs.existsSync(live) && sha(live) === m.hash;
  if (!ok) {
    bad++;
    console.log(`${restore ? 'RESTORED' : 'DIFFERS '} ${m.rel}`);
    if (restore) { fs.mkdirSync(path.dirname(live), { recursive: true }); fs.copyFileSync(path.join(PRISTINE, NAME, m.rel), live); }
  }
}
console.log(bad ? `${bad} file(s) ${restore ? 'restored from the pristine copy' : 'differ from the pristine copy'}` : `Dataset identical to the pristine copy (${manifest.length} files).`);
process.exit(bad && !restore ? 1 : 0);
