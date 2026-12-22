/**
 * One-command cleanup after hands-on testing (see TEST-GUIDE-SIMPLE.md).
 *   npm run test-cleanup:preview   shows what would be removed, changes nothing
 *   npm run test-cleanup           removes the test data from Tally AND resets the IMS to the clean demo data
 *
 * What counts as test data in Tally (nothing else is touched):
 *   - vouchers whose Reference starts with "S7-" (everything the IMS sent), or whose narration contains "IMS test"
 *   - stock items and ledgers whose name starts with "Demo IMS Test"
 * Then the IMS database is reloaded from the original demo dataset (users and settings are kept), and masters/vouchers are
 * pulled back and reconciled so you can see both systems agree.
 */
import { requireConfig, config } from '../config.js';
import { pool } from '../db/pool.js';
import { ping, pullMasters, reconcile } from '../tally/sync.js';
import { tallyPost, tallyConfig } from '../tally/client.js';
import { collectionRequest, parseCollection, nameOf, esc, parseImportResponse } from '../tally/xml.js';
import { INVENTORY_VOUCHER_TYPES, LEDGER_VOUCHER_TYPES, parseTallyVouchers, voucherCollectionXml, pullLedgerVouchers } from '../tally/vouchersync.js';
import { runImport } from '../importer/run.js';

const MAX_VOUCHERS = 80;                 // sanity limit: a "test cleanup" that matches more than this is probably wrong
const preview = process.argv.includes('--preview');
const mon = (d: string) => `${Number(d.slice(6))}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(4, 6)) - 1]}-${d.slice(0, 4)}`;
const ORDER = ['Receipt', 'Payment', 'Contra', 'Journal', 'Credit Note', 'Debit Note', 'Sales', 'Purchase', 'Sales Order', 'Purchase Order', 'Stock Journal', 'Material Out'];

async function main() {
  requireConfig();
  const p = await ping();
  if (!p.reachable || !p.companyLoaded) throw new Error(`Tally is not ready (${p.error ?? 'company not open'}). Open TallyPrime on the company first.`);
  const { company } = await tallyConfig();

  const found: { type: string; number: string; date: string; reference: string; narration: string }[] = [];
  let total = 0;
  for (const t of [...INVENTORY_VOUCHER_TYPES, ...LEDGER_VOUCHER_TYPES]) {
    for (const v of parseTallyVouchers(await tallyPost(voucherCollectionXml(company, t), undefined, 90000))) {
      total++;
      if (v.reference.startsWith('S7-') || /IMS test/i.test(v.narration)) found.push({ type: v.type, number: v.number, date: v.date.replaceAll('-', ''), reference: v.reference, narration: v.narration });
    }
  }
  const listNames = async (type: string, tag: string) => parseCollection(await tallyPost(collectionRequest({ company, id: 'S7Cleanup', type, fetch: ['NAME'] })), tag).map(nameOf);
  const items = (await listNames('StockItem', 'STOCKITEM')).filter((n) => /^Demo IMS Test/i.test(n));
  const ledgers = (await listNames('Ledger', 'LEDGER')).filter((n) => /^Demo IMS Test/i.test(n));

  console.log(`Tally holds ${total} vouchers. Test data found: ${found.length} voucher(s), ${items.length} stock item(s), ${ledgers.length} ledger(s).`);
  for (const f of found) console.log(`  voucher  ${f.type.padEnd(15)} no.${f.number.padEnd(5)} ${f.date}  ${f.reference || '(keyed in Tally)'}  "${f.narration}"`);
  for (const n of items) console.log(`  item     ${n}`);
  for (const n of ledgers) console.log(`  ledger   ${n}`);
  if (found.length > MAX_VOUCHERS) throw new Error(`Matched ${found.length} vouchers (more than ${MAX_VOUCHERS}); refusing to delete. Something is unusual, ask for help.`);
  if (preview) { console.log('\nPreview only: nothing was changed.'); return; }

  const send = async (kind: 'Vouchers' | 'All Masters', body: string) => {
    const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>${kind}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></DESC><DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${body}</TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
    const raw = await tallyPost(xml);
    return { deleted: Number(raw.match(/<DELETED>(\d+)<\/DELETED>/)?.[1] ?? 0), r: parseImportResponse(raw) };
  };

  found.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  let failed = 0;
  for (const f of found) {
    const { deleted, r } = await send('Vouchers', `<VOUCHER DATE="${mon(f.date)}" TAGNAME="Voucher Number" TAGVALUE="${esc(f.number)}" VCHTYPE="${esc(f.type)}" ACTION="Delete"><DATE>${f.date}</DATE><VOUCHERTYPENAME>${esc(f.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(f.number)}</VOUCHERNUMBER></VOUCHER>`);
    console.log(`  deleted ${f.type} no.${f.number}: ${deleted ? 'ok' : 'FAILED ' + r.lineErrors.join('; ')}`);
    if (!deleted) failed++;
  }
  for (const [tag, names] of [['STOCKITEM', items], ['LEDGER', ledgers]] as const) {
    for (const n of names) {
      const { deleted, r } = await send('All Masters', `<${tag} NAME="${esc(n)}" ACTION="Delete"><NAME>${esc(n)}</NAME></${tag}>`);
      console.log(`  deleted ${tag.toLowerCase()} ${n}: ${deleted ? 'ok' : 'FAILED ' + r.lineErrors.join('; ')}`);
      if (!deleted) failed++;
    }
  }
  if (failed) throw new Error(`${failed} item(s) could not be deleted in Tally; stopping BEFORE resetting the app so the two stay in step. Fix those in Tally by hand (Alt+D), then run this again.`);

  console.log('\nResetting the app to the clean demo data (your users and settings are kept)...');
  await runImport(config.datasetDir, true);
  // the throw-away person the story guide creates (Chapter on people and safety)
  const gone = await pool.query(`delete from app_users where username = 'story.newhire'`);
  if (gone.rowCount) console.log('Removed the story.newhire account.');
  console.log('Pulling from Tally and comparing...');
  const m = await pullMasters();
  const v = await pullLedgerVouchers();
  const rec = await reconcile();
  console.log(`  masters: ${m.itemsCreated} new items, ${m.ledgersCreated} new ledgers`);
  console.log(`  vouchers: scanned ${v.scanned}, already known ${v.alreadyKnown}, newly imported ${v.imported}`);
  console.log(`  reconcile: ${rec.summary.stockMismatches} stock differences, ${rec.summary.partyMismatches} party differences`);
  const clean = rec.summary.stockMismatches === 0 && rec.summary.partyMismatches === 0 && v.imported === 0;
  console.log(clean ? '\nALL CLEAN: Tally and the app are back to the original demo data and agree.' : '\nNOT FULLY CLEAN: see the numbers above.');
  if (!clean) process.exitCode = 1;
}

main().then(() => pool.end()).catch((e) => { console.error('\nERROR:', e.message); pool.end().finally(() => process.exit(1)); });
