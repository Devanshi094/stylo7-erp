# Stylo7 IMS: complete guide, start to end

For the person installing it, the people using it every day, and whoever looks after it.
Written against the system as built and tested (demo company *DEMO APPAREL WORKS - SYNTHETIC*, TallyPrime 7.2.1 Educational).
The shorter technical README is [README.md](README.md).

---

## Contents

1. [What you have, in one page](#1-what-you-have-in-one-page)
2. [One-time setup](#2-one-time-setup)
3. [First login and users](#3-first-login-and-users)
4. [Daily work, screen by screen](#4-daily-work-screen-by-screen)
5. [Tally sync: how the two systems stay equal](#5-tally-sync-how-the-two-systems-stay-equal)
6. [Routines: daily, weekly, month-end](#6-routines)
7. [Administration](#7-administration)
8. [Backups, restore, updates, the service](#8-backups-restore-updates-the-service)
9. [Going live with the real company](#9-going-live-with-the-real-company)
10. [Troubleshooting](#10-troubleshooting)
11. [Reference](#11-reference)

---

## 1. What you have, in one page

```
  Browser (any PC)            Stylo7 IMS (Windows service)            PostgreSQL            TallyPrime
  http://localhost:4000  <->  web app + API + sync worker       <->   database    ...      accounting books
                                          |                                                    ^
                                          +------- XML over HTTP, port 9000 ------------------+
```

| Part | Job |
|---|---|
| **TallyPrime** | The **book of record for accounting**. Ledgers, GST ledgers, receipts, payments, bank, the final accounts. |
| **Stylo7 IMS** | The **operational system**: stock by item/size/colour, sales and purchase documents with GST, production with bills of materials, job work, outstanding and ageing, dashboards. |
| **Sync** | Documents you make in the IMS are sent to Tally. Things keyed in Tally (receipts, payments, sales, purchases, stock journals...) are pulled into the IMS. A reconcile screen proves both agree. |

**Who does what**

| Role | Typical person | Can do |
|---|---|---|
| `admin` | owner / IT | everything, including users, settings, audit log |
| `sales` | sales desk | sales invoices, sales orders, credit notes, customers; read everything |
| `store` | stores / purchase | items, purchases, debit notes, purchase orders, BOM, production, job work, stock journals |
| `accounts` | accountant | Tally Sync actions, GST, outstanding, read everything |

Everyone signed in can **read** every screen; roles only limit what you can **change**.

---

## 2. One-time setup

Do this once per machine. Total time: about an hour, most of it installers.

### 2.1 What must be installed

| Software | Version | Notes |
|---|---|---|
| Windows 10/11 64-bit | | the machine that stays on and runs Tally |
| Node.js | 20 or newer | |
| PostgreSQL | 17 | listens on `localhost:5432` |
| TallyPrime | 7.x (Educational Mode is free) | the machine running the IMS must be able to reach Tally |

### 2.2 TallyPrime

1. Install TallyPrime from tallysolutions.com (choose Educational Mode when asked for a license).
2. Put the company data in its own folder, e.g. `C:\TallyDemo\Native Tally Company` (it contains the company folder `100000`).
3. **Make the company open automatically.** Edit `C:\Program Files\TallyPrime\tally.ini` as administrator and set
   `Data=C:\TallyDemo\Native Tally Company` (keep `Load=100000`). Restart Tally; the company should open by itself.
   *(Without this you must use Select Company > Specify Path every time Tally starts.)*
4. **Switch on the gateway the IMS talks to:** in Tally press **F1 Help > Settings > Connectivity > Client/Server configuration**, set *TallyPrime acts as* **Server** and *Port* **9000**, accept (Ctrl+A).
5. Leave Tally open on the company's **Gateway of Tally** screen. Do not leave dialogs open: they block the gateway.

> **Educational mode limit:** Tally only accepts voucher dates on the **1st, 2nd and 31st** of a month. A voucher dated otherwise will show as *failed* in the Sync Centre. A paid license removes the limit.

### 2.3 PostgreSQL and the app

```powershell
cd D:\STYL07\app
copy .env.example .env      # then edit .env (see below)
npm install
npm run db:init             # creates tables; on a NEW database prints the first admin password ONCE
npm run import              # loads the demo company data and runs 32 integrity checks (demo only)
npm run build               # builds the web UI and the server
```

`.env` needs at least:

| Setting | Meaning |
|---|---|
| `DATABASE_URL` | `postgres://USER:PASSWORD@localhost:5432/stylo7` (create the empty database `stylo7` first) |
| `JWT_SECRET` | a random string of **32+ characters**; the server refuses to start otherwise |
| `TALLY_URL` | normally `http://localhost:9000` |
| `TALLY_COMPANY` | the company name exactly as Tally shows it |

Optional: `HOST`, `PORT`, `CORS_ORIGINS`, `ADMIN_PASSWORD`, `BACKUP_DIR`, `BACKUP_KEEP`, `HSTS` (all explained in `.env.example`).
`.env` holds secrets and is never committed to git.

### 2.4 Run it as a service (recommended)

```powershell
.\scripts\install-service.ps1
```

Windows asks for administrator rights once. The IMS then starts with Windows, restarts itself within seconds if it crashes, and listens at **http://localhost:4000**.
Check: `Get-Service stylo7ims.exe`.

For other PCs on the network to use it: set `HOST=0.0.0.0` in `.env`, allow TCP **4000** in Windows Firewall, `Restart-Service stylo7ims.exe` (as administrator). The app speaks plain HTTP, so keep it on a trusted network or put it behind an HTTPS proxy.

### 2.5 Turn on daily backups

```powershell
.\scripts\schedule-backup.ps1 -At 02:00
```

Then run `npm run backup` and `npm run backup:verify` once to prove it works, and **copy the `backups` folder somewhere off this machine** regularly. See [section 8](#8-backups-restore-updates-the-service).

### 2.6 Check everything is connected

1. Open http://localhost:4000 and sign in (next section).
2. Go to **Tally Sync**. The *Connection* card must say **Connected** and show your company.
3. Click **Pull masters from Tally** then **Reconcile with Tally**. A healthy install says **0 stock and 0 party differences**.

---

## 3. First login and users

1. Open http://localhost:4000.
2. **New database:** sign in as `admin` with the password printed by `npm run db:init` (or your `ADMIN_PASSWORD`).
   **Existing demo database:** `admin` / `admin123` still opens the door once.
3. The app **forces a new password**: at least 10 characters, letters and numbers, not a common password, not containing your username.
4. **Admin > Users > Add user** for everybody else: pick a role and a temporary password; they must change it at their first login.
5. Forgot password: an admin uses **Set password** on that user (gives a new temporary one, unlocks the account).

Safety built in: 5 wrong passwords lock an account for 15 minutes; disabling a user or changing a password ends their sessions at once; the last active admin cannot be disabled; sessions last 8 hours.

---

## 4. Daily work, screen by screen

The left menu: **Dashboard, Items & Stock, Sales, Purchases, Parties, Outstanding, Production, GST, Tally Sync, Reports, Admin**.
Tables can be searched and paged; most pages have an **Export Excel** button.

### 4.1 Dashboard
At a glance: finished-goods and raw-material stock value, low-stock count, last-30-day sales, receivables and payables (with overdue), tally outbox state, sales vs purchases by month, receivables ageing, sales by category. Click the blue links to jump to the detail.

### 4.2 Items & Stock
- **Find stock:** search by name or code; filter by category, style, size, colour; tick **Low stock only**.
- **Click an item** to see its full **stock ledger** (every movement with running balance), its **bill of materials** and cost.
- **New item** (store/admin): the **name must match the Tally stock item name exactly**. Set unit, stock group, HSN (4-8 digits), GST %, standard cost, selling rate, reorder level. A new item reaches Tally with *Tally Sync > Push new masters*.
- The *low* badge appears when stock is at or under the reorder level.

### 4.3 Parties (customers and suppliers)
- Tabs **Customer / Supplier**; click a row to edit.
- **New customer/supplier:** the name must match the Tally ledger name. Enter **GSTIN** and press **Validate** (checks format and check-digit and fills the state); otherwise choose the state manually. Set credit days (drives due dates).
- The state decides GST: same state as your company = CGST+SGST, otherwise IGST.
- *Outstanding* shows what the party owes (or you owe).

### 4.4 Sales
Tabs: **Sales** (invoice), **Sales Order**, **Credit Note**.
1. **New Sales** > pick the document type, date, customer.
2. Type in the item box to add lines. Rate defaults to the item's selling rate; change if needed. The app warns *only N in stock* and will not let you oversell.
3. **Save.** The app calculates GST per line from the item's rate and the customer's state, posts stock, creates the bill (due date = credit days), and queues the voucher for Tally.
4. **Credit Note:** choose the original invoice in *Against invoice*; you cannot return more than was invoiced. Stock comes back and the bill reduces.
5. **Sales Order:** reserves nothing and posts nothing; it records the order (with a due date) and goes to Tally as an order.
6. Click any row to see lines, CGST/SGST/IGST, ledger postings and **Tally status**. **Preview Tally XML** shows exactly what will be sent.
7. **Cancel voucher** works only while it has **not** reached Tally (status pending/failed). After that, cancel it in Tally; the next pull brings the change in.

### 4.5 Purchases
Same screen as Sales for **Purchase**, **Purchase Order**, **Debit Note**. A purchase adds stock and a payable bill (input tax recorded); a debit note returns goods to the supplier.

### 4.6 Outstanding
Tabs **Receivable / Payable**. Top: ageing by party (Not due, 1-30, 31-60, 61-90, 90+). Below: every open bill, filterable to **Overdue**. **Export Excel** for chasing payments.
Receipts and payments are entered in **Tally**; they appear here after the next *Pull vouchers* (automatic, usually within 20 seconds, or press the button).

### 4.7 Production
Tabs: **Orders, BOM, Job work, WIP & scrap**.

- **BOM:** search a finished item, edit *qty per piece* of each component, add components, **Save BOM**. Shows cost per piece at standard cost.
- **Orders:** pick the finished item and quantity > **Create order**. The screen lists material required and flags *short* components. When production is done, set the completion date and press **Complete**: the BOM is consumed, finished goods are added, and a **Stock Journal** is queued for Tally. **Variance** compares planned vs actual consumption and values the difference.
- **Job work:** issue material to an outside job-work supplier (**Material Out**): choose supplier, date, materials and quantities.
- **WIP & scrap:** shows work-in-process and scrap stock, and lets you post a manual **stock journal** (consume items, produce items) for rework, scrap or moving material to WIP.

All production postings refuse to push stock below zero.

### 4.8 GST
Choose the date range at the top.
- **Summary:** outward supplies (sales less credit notes) and inward supplies / input credit (purchases less debit notes) by rate, with CGST, SGST, IGST and **net GST payable**.
- **HSN summary:** HSN-wise outward quantity, taxable value, tax.
- **Register:** voucher-wise outward or inward register with GSTIN and place of supply.
- **Missing GSTIN:** parties to fix before filing.
- **Export** to Excel for your accountant.

This prepares data. It **does not file returns**. The default HSN codes and the rate rule (5% up to ₹2,500 per piece, 18% above) are starting points; have the CA confirm them.

### 4.9 Reports
**Sales analysis** (by category, style, size or colour), **Stock by category**, **Low stock**, **Slow movers** (no sale in 90 days), plus Excel exports of sales register.

---

## 5. Tally sync: how the two systems stay equal

Open **Tally Sync**. The cards show **Connection**, **Company**, **Queue** (pending/sent/failed/dead) and **Last reconcile**.

### 5.1 The buttons
| Button | What it does | When |
|---|---|---|
| **Pull masters from Tally** | Brings in items, stock groups, units and ledgers that exist in Tally but not here. Never deletes. | after someone adds an item/party in Tally; before pulling vouchers that use them |
| **Push new masters** | Creates in Tally the items and parties made in the IMS | after you add a new item or party here, before sending its vouchers |
| **Send queued vouchers now** | Sends waiting IMS documents to Tally | any time (it also runs by itself every 10 s) |
| **Pull vouchers entered in Tally** | Imports receipts, payments, contra, journals, sales, purchases, notes, orders, stock journals made in Tally; applies bill settlements | any time (automatic, usually within 20 seconds) |
| **Reconcile with Tally** | Compares closing stock of every item and every party balance with Tally and lists differences | daily, and after anything odd |

### 5.2 Voucher status (Outbox tab)
| Status | Meaning | Action |
|---|---|---|
| **pending** | waiting; or Tally was unreachable | nothing: it retries by itself |
| **sent** | Tally accepted it | none |
| **failed** | Tally rejected it; the message says why (unknown ledger, bad date...) | fix the cause, press **Retry** |
| **dead** | failed 8 times | fix the cause, press **Retry** (resets it) |

Nothing is lost if Tally is closed: documents queue and go when Tally is back. A voucher is never sent twice: before any retry the app asks Tally whether it already holds it (matching the IMS number stored in Tally's *Reference* field; Tally assigns its own invoice number, e.g. IMS `S7-SAL-000002` appears in Tally as invoice 572).

### 5.3 Rules of thumb
- Create **masters first**: new party or item in the IMS > *Push new masters* > then documents.
- Items and parties must exist on **both** sides with **identical names**.
- Keep Tally **open on the company** on the IMS machine and no dialog open.
- Vouchers **edited or deleted in Tally** are updated in the IMS. Renaming an existing item or party in Tally is not; use Reconcile to spot differences.
- IMS-numbered vouchers are `S7-` (e.g. `S7-SAL-000123`); vouchers imported from Tally are `TLY-…`; the demo dataset ones are `D-…`.

---

## 6. Routines

**Every morning (accounts, 5 minutes)**
1. Tally Sync: Connection = **Connected**. Queue shows no *failed* or *dead*.
2. **Pull vouchers entered in Tally**, then **Reconcile with Tally**: both should show 0 differences.
3. Outstanding > Receivable > filter **Overdue**: chase.

**During the day**
- Sales/store make documents; they flow to Tally by themselves. Anything *failed* shows a red message.

**Weekly**
- Reports > Low stock and Slow movers: reorder or discount.
- Production > Orders: complete finished orders; look at **Variance** for waste.
- GST > **Missing GSTIN**: collect GSTINs.

**Month-end**
1. Pull vouchers, reconcile (must be 0 differences).
2. GST > set the month > export Summary, HSN summary and registers for the CA.
3. Outstanding > export receivables and payables.
4. Reports > Stock by category: compare with Tally's Stock Summary.
5. `npm run backup` (or confirm the scheduled one ran) and copy the backups off the machine. Also back up Tally's own data folder.

---

## 7. Administration

**Admin** (admins only):
- **Users:** add, disable/enable, set temporary password; badges show *must change password* and *locked*.
- **Company:** company name, **home state code** (the state your sales originate from: it decides CGST/SGST vs IGST), company GSTIN. Changes affect documents created afterwards.
- **Audit log:** last 300 actions (logins, failed logins, creations, syncs, password changes).
- **Data checks:** integrity checks against the original dataset. After you start creating real documents, stock and balances **will legitimately differ** from the demo snapshots.
- **Reload demo dataset:** wipes **everything** and reloads the demo data. Needs the typed phrase `WIPE ALL DATA` and is disabled in production mode. Never use on real data.

**Tally Sync > Settings** (admin): Tally URL, company name, **Tax mode** and the **ledger names** used when posting.
- `demo` tax mode: one *Demo Output Tax / Demo Input Tax* ledger (matches the demo company).
- `gst` tax mode: separate *CGST / SGST / IGST* ledgers for input and output (create them in Tally first, then match the names here).

---

## 8. Backups, restore, updates, the service

### Backups
```powershell
npm run backup            # backups\stylo7-<time>.dump + checksum; keeps the newest 14
npm run backup:verify     # restores the newest into a scratch database, compares counts, deletes it
npm run restore -- backups\<file>.dump     # restores into stylo7_restore (never the live DB by default)
```
- Scheduled daily by `scripts\schedule-backup.ps1`. Test restores now and then: a backup you have never restored is a hope, not a backup.
- The dump covers the **IMS database only**. Back up Tally separately (Tally's Backup option, or copy the company folder while Tally is closed).
- Keep a copy **off this computer**.
- To restore over the live database (disaster only): stop the service, `npm run restore -- <file> --overwrite-live --yes`, start the service.

### Updating the app after a code change
```powershell
npm run build
Restart-Service stylo7ims.exe        # from an administrator PowerShell
```

### The service
```powershell
Get-Service stylo7ims.exe                    # state
Restart-Service stylo7ims.exe                # restart (admin)
.\scripts\install-service.ps1 -Uninstall     # remove
```
Logs: `server\dist\daemon\stylo7ims.out.log` (application), `stylo7ims.err.log`, `stylo7ims.wrapper.log`.

---

## 9. Going live with the real company

The demo data is synthetic. To run the real business:

1. **In Tally:** create the real company (with GST enabled if applicable), masters (stock groups, units, stock items, godowns, ledgers, parties with GSTIN), opening stock and opening balances. Create the GST ledgers (CGST/SGST/IGST, input and output) and your sales, purchase, sales-return and purchase-return ledgers.
2. **In the IMS:** use a **new, empty database** (not the demo one):
   `create database stylo7_live`, set `DATABASE_URL` to it, `npm run db:init` (note the admin password shown once). **Do not run `npm run import`.**
3. **Admin > Company:** set company name, **home state code**, company GSTIN.
4. **Tally Sync > Settings:** set Tally URL and **company name**, **Tax mode = gst**, and the ledger names exactly as in Tally.
5. **Pull masters** to bring items and parties into the IMS. Open **Items & Stock** and set each item's **HSN, GST %, reorder level, standard cost, selling rate**; open **Parties** and fix GSTIN/state/credit days. Have the CA confirm HSN and rates.
6. Add **BOMs** for finished goods (Production > BOM).
7. **Pull vouchers** (brings in existing vouchers), then **Reconcile**.

> **Important limit you must plan for.** *Pull masters* creates items with **zero opening quantity** and ledgers without opening balances. If the real Tally company already holds opening stock or opening party balances, the IMS will not know them and **Reconcile will show differences equal to those opening amounts**. Before go-live either (a) start the real company from zero in both systems and enter opening stock through a Purchase/Stock Journal dated at the start, or (b) ask for the opening-balance import to be built. Do not go live until Reconcile shows 0 differences.

> **Real GST mode is not yet proven live** (it needs a GST-enabled Tally company). Before relying on it, in a test company: push one sale to a customer in the same state and one in another state; confirm Tally shows CGST+SGST for the first and IGST for the second and that Reconcile is 0.

Also before go-live: have the CA review the HSN/rate defaults; change all passwords; schedule backups; decide on HTTPS if used beyond one trusted network; use a **paid Tally license** (educational dates are limited).

---

## 10. Troubleshooting

| What you see | Likely cause | Fix |
|---|---|---|
| Can't open http://localhost:4000 | service stopped | `Get-Service stylo7ims.exe`; `Restart-Service` (admin); read `stylo7ims.err.log` |
| Service won't start; log says JWT_SECRET | secret missing or under 32 chars | set a long random `JWT_SECRET` in `.env`, restart |
| Sync card: **Not reachable** | Tally closed, wrong port, or Server not enabled | open Tally and the company; F1 > Settings > Connectivity > Client/Server = Server, port 9000 |
| Connection: **Company not open** | Tally is open but on the company list | open the company (Gateway of Tally screen); set the `Data=` path in `tally.ini` so it auto-opens |
| Tally says *Not responding* / frozen | a request or dialog is blocking it | wait a few minutes, close any dialog; if still frozen, restart Tally. Pending vouchers just wait |
| Voucher **failed**: *Ledger '...' does not exist* | party/ledger not in Tally | **Push new masters**, then **Retry** |
| Voucher **failed**: *Stock item '...' does not exist* | item not in Tally | same: **Push new masters**, **Retry** |
| Voucher **failed**: *Educational mode ... date* | date is not 1st, 2nd or 31st | re-create it on an allowed date (cancel the failed one in the IMS) or use a licensed Tally |
| Voucher **failed**: ledger name (Output CGST etc.) missing | GST ledgers not created or named differently | create them in Tally or fix names in Tally Sync > Settings |
| Pull vouchers warning *item(s) not in IMS (pull masters first)* | Tally voucher uses something new | **Pull masters**, then **Pull vouchers** again |
| Reconcile shows stock differences | vouchers in one system not in the other, or edited/deleted in Tally, or opening stock mismatch | pull vouchers; look at the item's stock ledger vs Tally's stock voucher register; fix at the source |
| "Insufficient stock" when selling | system stock is lower than you think | check the item's stock ledger; record the missing purchase/production first |
| Login keeps failing | wrong password; after 5 attempts the account locks 15 min | wait, or an admin does **Set password** |
| "You must change your password" on every page | first login / reset | complete the change-password screen |
| Page shows *Session expired* | 8-hour limit, or password/role changed | sign in again |
| Numbers on Dashboard differ from Tally | demo snapshot vs live changes, or unsynced items | Pull vouchers, Reconcile |

If something is wrong and you are unsure: **do not delete anything.** Check Tally Sync > Log and Admin > Audit log, take a backup (`npm run backup`), then ask.

---

## 11. Reference

**Addresses and ports:** IMS `http://localhost:4000`; Tally gateway `http://localhost:9000`; PostgreSQL `localhost:5432`.

**Folders**
| Path | Contents |
|---|---|
| `D:\STYL07\app` | the application (`README.md`, `GUIDE.md`, `.env`, `scripts\`) |
| `app\server\dist` | compiled server and service logs (`daemon\`) |
| `app\web\dist` | compiled web UI |
| `app\backups` | database backups |
| `C:\TallyDemo\Native Tally Company` | the Tally company data |
| `C:\Program Files\TallyPrime\tally.ini` | Tally settings (backup `tally.ini.bak-stylo7`) |
| `D:\STYL07\secrets\pg.env` | local PostgreSQL admin credentials (keep private) |

**Commands**
| Command | Does |
|---|---|
| `npm run db:init` | create/upgrade tables and the first admin |
| `npm run import` | load the demo dataset (demo only) |
| `npm run build` | build UI and server |
| `npm run start:server` | run by hand (dev); the service runs the compiled one |
| `npm test` | 87 automated tests on a separate test database |
| `npm run tally:check` | read-only live check of Tally connection, master pull and reconcile |
| `npm run backup` / `backup:verify` / `restore -- <file>` | backups |
| `.\scripts\install-service.ps1 [-Uninstall]` | install/remove the Windows service |
| `.\scripts\schedule-backup.ps1 -At 02:00` | schedule daily backups |

**Numbering:** `S7-SAL` sales, `S7-PUR` purchase, `S7-CN` credit note, `S7-DN` debit note, `S7-SO` sales order, `S7-PO` purchase order, `S7-SJ` stock journal, `S7-MO` material out, `S7-PRD` production order.

**GST in one paragraph:** each item carries an HSN and GST %. On save, tax per line = taxable value x rate. If the party's state equals the company's home state, tax splits half CGST / half SGST (paise remainders go to SGST so parts add up exactly); otherwise it is IGST. Credit/debit notes reverse the original. Reports net them off.

**What it does not do (yet):** file GST returns; import Tally opening balances automatically; follow renames of items or parties made in Tally; run over HTTPS or two-factor login by itself; verified-live real-GST mode.
