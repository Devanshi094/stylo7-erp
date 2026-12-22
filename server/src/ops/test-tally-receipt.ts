/**
 * Simulates the accounts person keying a Receipt directly in TallyPrime (see TEST-GUIDE-SIMPLE.md).
 *   npm run test-tally-receipt
 * Finds the latest open IMS sales invoice for Demo Customer 004 that Tally already has, and keys a Rs 500 receipt against it in Tally
 * with the narration "IMS test receipt" (so `npm run test-cleanup` can remove it later). Nothing is changed in the IMS: you then use
 * "Pull vouchers entered in Tally" to bring it in.
 */
import { requireConfig } from '../config.js';
import { pool } from '../db/pool.js';
import { ping } from '../tally/sync.js';
import { tallyPost, tallyConfig } from '../tally/client.js';
import { esc } from '../tally/xml.js';

async function main() {
  requireConfig();
  const p = await ping();
  if (!p.reachable || !p.companyLoaded) throw new Error('Tally is not ready. Open TallyPrime on the company (Gateway of Tally screen) and try again.');
  const bill = (await pool.query(
    `select b.bill_reference, b.remaining, o.status from bills b join tally_outbox o on o.voucher_id = b.bill_reference
     where b.party_ledger_id = 'L0024' and b.bill_reference like 'S7-SAL-%' and b.remaining >= 500 and o.status = 'sent' order by b.invoice_date desc, b.bill_reference desc limit 1`)).rows[0];
  if (!bill) throw new Error('No suitable invoice yet. Make the sale to Demo Customer 004 first (Mission 5) and make sure it says "sent" in Tally Sync > Outbox.');
  const { company } = await tallyConfig();
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></DESC><DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">`
    + `<VOUCHER VCHTYPE="Receipt" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><NARRATION>IMS test receipt</NARRATION><PARTYLEDGERNAME>Demo Customer 004</PARTYLEDGERNAME>`
    + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Demo Settlement Bank</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-500.00</AMOUNT></ALLLEDGERENTRIES.LIST>`
    + `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Demo Customer 004</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>500.00</AMOUNT>`
    + `<BILLALLOCATIONS.LIST><NAME>${esc(bill.bill_reference)}</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>500.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
  const raw = await tallyPost(xml);
  const created = Number(raw.match(/<CREATED>(\d+)<\/CREATED>/)?.[1] ?? 0);
  if (!created) throw new Error(`Tally did not accept the receipt: ${raw.replace(/\s+/g, ' ').slice(0, 300)}`);
  console.log(`DONE: a receipt of Rs 500 from Demo Customer 004 was keyed in Tally against invoice ${bill.bill_reference} (dated 31-Aug-2025).`);
  console.log('The app does not know about it yet. In the app: Tally Sync > "Pull vouchers entered in Tally".');
}
main().then(() => pool.end()).catch((e) => { console.error('\nERROR:', e.message); pool.end().finally(() => process.exit(1)); });
