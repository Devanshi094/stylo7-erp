# Stylo7 IMS: inventory management with Tally integration

Inventory, sales, purchase, production and GST for an apparel manufacturer, kept in sync with **TallyPrime** (Tally stays the book of record for accounting).
Built against the client's synthetic dataset *DEMO APPAREL WORKS - SYNTHETIC* (327 items, 2,089 vouchers, Apr-Sep 2025).

> **Not in this repository:** the client dataset, secrets (`.env`), database backups and the generated PDF/video files. Put the dataset in the folder named by `DATASET_DIR` in `.env`; the import and the tests need it.

**Stack:** Node 20 + TypeScript, Fastify, Drizzle ORM, PostgreSQL 17 · React + Vite + Tailwind · JWT auth · Vitest.

## 1. First-time setup

Prerequisites: Node 20+, PostgreSQL 17 running on `localhost:5432`.

```powershell
cd D:\STYL07\app
copy .env.example .env          # then edit DATABASE_URL and JWT_SECRET (never commit .env)
npm install
# create the database once (psql -U postgres -c "create database stylo7"), then:
npm run db:init                 # creates tables, settings, numbering and the 4 starter users
npm run import                  # loads the 15 dataset CSVs and runs 32 integrity checks
npm run build                   # builds the web UI
npm run start:server            # serves API + UI on http://localhost:4000
```

For UI development run `npm run dev:server` and `npm run dev:web` (UI on http://localhost:5173, proxied to the API).

**First login.** On a fresh database `npm run db:init` creates one `admin` account and prints a random password **once** in the console (or uses `ADMIN_PASSWORD` from `.env` if you set it). You must change it at first login. Databases created before this hardening keep their old accounts, but any account still using a well-known demo password (`admin123`, `store123`, `sales123`, `accounts123`) is forced to choose a new password at its next login. Admins create other users under *Admin > Users* with a temporary password that the user must replace.

| Role | Can do |
|---|---|
| admin | everything, including users, settings, reload dataset |
| sales | sales invoices/orders/credit notes, parties |
| store | items, purchases, BOM, production, job work |
| accounts | Tally sync actions, GST, read everything |

## 2. Connecting TallyPrime

1. Install TallyPrime (educational mode is free). Open the demo company: copy `Apparel-Manufacturing-Synthetic-Tally-Demo\Native Tally Company` to `C:\TallyDemo`, then *Select Company > Specify Path*. (Or create a company and import the three XML files, see the dataset README.)
2. Enable the gateway: **F1 Help > Settings > Connectivity > Client/Server configuration**, set TallyPrime to act as **Server**, port **9000**. Keep Tally open with the company loaded while syncing.
3. In the app open **Tally Sync** and check the Connection card. Settings (URL, company name, ledger names, tax mode) live under *Tally Sync > Settings* (admin). Defaults come from `.env`.
4. From a terminal, a read-only live smoke test: `npm -w server run tally:check`.

**How the sync works**
- **Tally to IMS (vouchers):** *Pull vouchers entered in Tally* imports everything keyed directly in Tally: receipts, payments, contra, journals, **and** sales, purchases, credit/debit notes, sales/purchase orders, stock journals and material-out. Stock movements, GST split, ledger postings and bills are recreated in the IMS, and receipts/credit notes settle bill balances, so the IMS follows Tally. Already-known vouchers are skipped (matched by Tally's Reference field or GUID), so it is safe to run repeatedly; with `TALLY_AUTOSYNC=1` it checks every 10 seconds whether anything changed in Tally and reads only what changed, so new, edited and deleted vouchers normally appear within about 20 seconds (a full re-read runs every 30 minutes as a safety net). New items and parties are pulled the same way. A voucher that uses an item or party the IMS does not have is skipped with a warning (run *Pull masters* first), so stock is never half-updated. Vouchers edited or deleted in Tally are mirrored too (a deleted one is cancelled here and its stock restored).
- **Tally to IMS (masters):** *Pull masters* creates any stock groups, units, items and ledgers that exist in Tally but not here. It never deletes. *Reconcile* compares Tally's closing stock and party balances with the IMS and lists differences.
- **IMS to Tally:** every sales, purchase, credit/debit note, order, stock journal and material-out voucher you create is saved *and* queued in an outbox with a fixed voucher number (`S7-SAL-000001`…) that is also sent as the REMOTEID. A background worker (set `TALLY_AUTOSYNC=1`) or the *Send queued vouchers now* button sends them.
- **If Tally is closed:** vouchers stay `pending` and retry with backoff (up to 5 minutes between tries). Nothing is lost.
- **If Tally rejects a voucher** (unknown ledger, bad date…): status `failed` with Tally's message, retried with growing backoff, `dead` after 8 attempts. Fix the cause and press Retry. Use *Push new masters* when a new party/item has to be created in Tally first.
- **Orders** are sent with the customer/supplier line, so Tally keeps the party name; an order without a due date is sent with its own date.
- **No double posting:** before any retry the connector asks Tally whether the voucher number already exists, so a lost reply never creates a duplicate.
- Receipts, payments, contra and journals are entered in Tally and flow back into the IMS by the pull above.

**Tax modes** (Tally Sync > Settings): `demo` posts one Demo Output/Input Tax ledger (matches the demo company). `gst` posts Output/Input CGST, SGST and IGST ledgers and sends place of supply. For a real GST company, create those ledgers in Tally (or edit the names in settings).

**Tally startup:** Tally only lists companies from the `Data=` folder in `C:\Program Files\TallyPrime\tally.ini`. It is set to `C:\TallyDemo\Native Tally Company` (backup: `tally.ini.bak-stylo7`) so the demo company opens automatically with `Load=100000`. Also confirm Client/Server (port 9000) is still enabled after a restart.

**Educational-mode limit:** TallyPrime educational mode only accepts voucher dates on the **1st, 2nd and 31st** of a month. Vouchers on other dates are rejected by Tally and will show as `failed` in the outbox. The IMS itself accepts any date.

## 3. GST

Per-item HSN and rate; GSTIN with checksum validation on parties; place of supply from the party's GSTIN/state; intra-state sales split into CGST+SGST, inter-state into IGST (paise remainders always add up exactly). Pages: summary by rate, HSN summary, outward/inward registers, parties missing GSTIN, Excel exports.

Defaults to confirm with the client's CA: the HSN codes assigned to each category, and the apparel slab used for new sales (5% up to ₹2,500 per piece, 18% above). Imported history keeps the dataset's flat 5%. The demo dataset has no GSTINs, and the state shown for demo parties is synthetic. The module prepares data; it does **not** file returns.

## 4. Tests

```powershell
npm test                        # 109 tests on a separate database (stylo7_test), under a minute
npm -w server run typecheck
```

Covers: importer vs `VALIDATION.json`, stock vs `stock_snapshot.csv`, bills vs `bill_outstanding.csv`, ledger balances, GSTIN/GST maths, voucher XML, all voucher kinds, stock guards and concurrent overselling, returns limits, production and BOM variance, and the Tally connector (down, lost reply, rejection, dead-letter, UTF-16, reconcile) against a **mock Tally** (`npm -w server run mock-tally`, serves on port 9000 if you stop the real Tally).

## 4a. Hands-on testing helpers

For people who want to test by clicking: `docs/story-guide/` builds `STORY-TEST-GUIDE.pdf`, a story-mode, chapter-by-chapter guide covering every role with screenshots; `TEST-GUIDE-SIMPLE.html` is a click-to-copy checklist version; the technical version is `GUIDE-TESTING.md`.

```powershell
npm run test-users              # create/reset 4 ready-made TEST logins (test.admin / test.sales / test.store / test.accounts) that never ask for a password change
npm run test-users:remove       # delete them again (their passwords are written in the guide, so they are NOT secret: remove them on a real installation)
npm run test-tally-receipt      # simulate an accountant keying a Rs 500 receipt in Tally (narration "IMS test receipt")
npm run test-cleanup:preview    # list test data in Tally (vouchers with reference S7- or narration "IMS test"; items/ledgers named "Demo IMS Test...") - changes nothing
npm run test-cleanup            # delete that test data from Tally, reset the app to the clean demo data, then pull + reconcile (ends with "ALL CLEAN")
```

## 5a. Running as a Windows service

The app can run in the background and start automatically when Windows boots, with no one signed in.

```powershell
.\scripts\install-service.ps1               # builds the UI + server, installs and starts the service (asks for administrator rights once)
.\scripts\install-service.ps1 -Uninstall    # stops and removes it
Get-Service stylo7ims.exe                    # status (the Windows service name is "stylo7ims.exe")
Restart-Service stylo7ims.exe                # restart (from an administrator PowerShell)
```

- It runs the compiled server (`server\dist`) in **production mode** with background Tally sync on (`TALLY_AUTOSYNC=1`), reading settings from `.env`. Open http://localhost:4000.
- **After any code change:** `npm run build`, then `Restart-Service stylo7ims.exe` as administrator.
- **Crash recovery:** if the app process dies, the service starts a new one after about 2 seconds (tested by killing it: back in about 3 s). After 10 quick failures in a row it stops trying; check the logs.
- **Logs:** `server\dist\daemon\stylo7ims.out.log` (application), `.err.log` and `.wrapper.log` (service wrapper).
- **Network access:** the server listens on this machine only (`127.0.0.1`). To let other PCs reach it, set `HOST=0.0.0.0` in `.env`, allow TCP 4000 in Windows Firewall, restart the service, and see the HTTPS note under Security.
- **Account:** the service runs as `LocalSystem` (the default of the wrapper). It uses the Node.js path it was installed with, so re-run the install script if you change the Node version.
- **Tally must be open** on this machine (or reachable at `TALLY_URL`) for syncing; while it is closed vouchers queue and retry.
- The service wrapper is the `node-windows` npm package (MIT) which bundles WinSW; it is only used by the install script.

## 5. Security and operations

- **Passwords:** minimum 10 characters with letters and numbers, no common passwords, must not contain the username; hashed with bcrypt (cost 12). Admin-set and reset passwords are temporary: the user must change them at first login.
- **Lockout and rate limits:** 5 wrong passwords lock an account for 15 minutes (a reset or re-enable unlocks it); login is limited to 10 attempts/minute per client and the API to 600 requests/minute. Failed and locked logins are in the audit log. Login responses are identical for unknown, wrong-password and locked cases.
- **Sessions:** 8-hour tokens (HS256 only). Every request re-checks the database, so disabling a user, changing a password or changing a role ends that user's sessions immediately. Roles are enforced on the server, including who may cancel which document. The last active admin cannot be disabled or demoted.
- **HTTP:** strict Content-Security-Policy, no framing, `nosniff`; CORS is **off** unless `CORS_ORIGINS` lists origins; request bodies capped at 2 MB; the Authorization header is redacted from logs. HSTS is opt-in (`HSTS=1`, only behind HTTPS).
- **Destructive actions:** reloading the demo dataset needs the typed phrase `WIPE ALL DATA` and is disabled when `NODE_ENV=production`. Admin settings, data checks and audit log are admin-only.
- **Secrets:** `.env` (database URL, JWT secret) is git-ignored; the JWT secret must be 32+ random characters or the server will not start.
- **Not covered:** the app speaks plain HTTP. If it is reachable beyond one trusted LAN, put it behind an HTTPS reverse proxy (and then set `HSTS=1`). There is no two-factor login.

**Backups** (PostgreSQL custom-format dumps, checksummed):

```powershell
npm run backup                          # backups\stylo7-<timestamp>.dump + .sha256, keeps the newest 14
npm run backup:verify                   # restores the newest dump into a scratch database, compares row counts, drops it
npm run restore -- backups\<file>.dump  # restores into stylo7_restore (never over the live DB unless --overwrite-live --yes)
.\scripts\schedule-backup.ps1 -At 02:00 # one-time: daily Windows scheduled task
```

Run `backup:verify` after setting up the schedule, and copy the `backups` folder somewhere off this machine; a backup on the same disk does not survive disk failure. The dump covers the IMS database only; Tally's own data folder (`C:\TallyDemo`) needs its own backup (Tally's *Backup* option or a copy of the folder while Tally is closed).

## 5. Layout

```
server/src
  db/           schema.sql (DDL), schema.ts (Drizzle tables), pool, init
  importer/     CSV loader + validator
  services/     voucher creation (GST, stock guards, bills), production
  routes/       core, production, gst, reports, admin, tally
  tally/        xml builders/parsers, http client, outbox, sync, mock server
  gst/          GSTIN, tax split, default HSN rules
web/src         React pages (Dashboard, Items, Sales/Purchases, Parties, Outstanding,
                Production, GST, Tally Sync, Reports, Admin)
```

Reload the demo data any time with `npm run import -- --force` (**wipes** documents created in the app).

## 6. Known limits

- **Verified live (TallyPrime 7.2.1 EDU, demo company):** connection check, master pull (327 items, 160 ledgers matched) and reconciliation (327 items and 140 party balances, 0 differences). **Also verified live:** pushing one Sales voucher (posted correctly with tax; stock and party balance matched afterwards). Tally auto-numbers Sales vouchers (it stored `S7-SAL-000001` as invoice no. 571) and keeps the IMS number in the **Reference** field, which the duplicate check uses. **All eight voucher kinds** (sales, purchase, credit/debit note, sales/purchase order, stock journal, material out) were pushed live and reconciled with zero differences. Master push (a new item and customer) was also verified live. **Not yet verified live:** `gst` tax mode's master XML (HSN/GST details), the least certain part. Push one test voucher on an allowed date and re-run Reconcile before relying on it.
- Live TallyPrime stalls on per-ledger `CLOSINGBALANCE` collections over a period, so party balances use the Group Summary report. Avoid adding heavy collection requests.
- Cancelling in the app a document that is already in Tally deletes it from Tally (within a minute, while Tally is open).
- Tested only on TallyPrime 7.2.1 Educational, not on a licensed edition or Tally.ERP 9.
- Single company, single godown (the schema already carries godown names).
- Security: see section 5. The app serves plain HTTP and has no two-factor login. Run it as a service with section 5a, or by hand with `npm run start:server`.
