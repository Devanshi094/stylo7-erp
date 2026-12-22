# Stylo7 IMS: how to test everything, from login to the end

A hands-on test plan you can follow with a browser and TallyPrime open. Every test says **what to do** and **what you should see**.
Companion to [GUIDE.md](GUIDE.md) (how to use the system). Estimated time: **about 2.5 hours** for everything; Parts A-D and K alone take 45 minutes.

---

## 0. Before you start

### 0.1 What you need open
- The IMS at **http://localhost:4000** (the Windows service must be running: `Get-Service stylo7ims.exe` says *Running*).
- **TallyPrime** open on *DEMO APPAREL WORKS - SYNTHETIC*, on the Gateway of Tally screen, with no dialog open and Client/Server = Server on port 9000.
- A second browser window or a private window (for the role tests).
- Excel (or any spreadsheet app) for the export tests.

### 0.2 Starting state: a clean database
Both systems were **cleaned and reset** just before this guide was finalised: the developer test vouchers and test masters were deleted from Tally, and the IMS was reloaded with the original demo data. At the start:
- Tally holds exactly the **2,089** original vouchers; the IMS holds the same 2,089 (none created in the IMS yet).
- **Admin > Data checks** should show **all checks passing** (run it once now as test **1.6** below). It will legitimately start to differ as soon as you create documents, so run it *only before* your first test.
- *Write down your own value before each test and compare the change*; the numbers below are the clean starting point.

**Starting values (clean)**

| Item / party | Value |
|---|---|
| `DM-0060` Demo Lower Sport XL Grey | stock **270 pcs**, reorder level 25, HSN 6103, GST 5% |
| `DM-0019` Demo Lower Everyday S Navy | stock **495 pcs**, reorder level 25 |
| `DM-0001` Demo Fabric 01 | stock **8,964 mtr** (reorder 1,000) |
| `DM-0013` Demo Elastic | stock 6,367.3 mtr |
| `L0024` Demo Customer 004 | state **27** (same as the company), credit days 30, outstanding **36,622.95** |
| `L0027` Demo Customer 007 | state **24** (Gujarat: a different state, used for the IGST test) |
| `L0111` Demo Supplier 001 | state 27, credit days 30 |
| Items in the system | **327** (the first item you create gets code `DM-0328`) |
| Company home state | **27** (Maharashtra) |
| Low-stock items | **4** |
| Biggest overdue customer | Demo Customer 042, 48,337.80 |
| Accounts | `admin`, `store`, `sales`, `accounts`: all four **still use the old demo passwords and must change them at first login** |

### 0.3 Date rule for anything sent to Tally
TallyPrime Educational Mode only accepts **1st, 2nd or 31st** of a month. **Use the date 31-08-2025 on every document you create.** (The form defaults to today's date; that will be rejected by Tally. Test K8 uses that on purpose.)

### 0.4 Auto-send
The service sends new documents to Tally by itself **about every 30 seconds** and pulls Tally changes about every 10 minutes. So a new document usually shows **pending** for a few seconds and then **sent**. Use the **Tally Sync > Send queued vouchers now** button to speed it up.

### 0.5 Put "IMS test" in the Narration
Type **IMS test** in the *Narration* box of every document you create. It makes them easy to find in Tally's Day Book and to clean up later.

### 0.6 Record your results
Copy this table to a notes file and mark each test **P** (pass) / **F** (fail) with a note:

`A1 A2 A3 ... K12 ...` (the IDs used below).

---

## 1. Automated checks first (10 minutes)

These need no clicking and cover the most logic. Run in PowerShell:

```powershell
cd D:\STYL07\app
npm run typecheck          # expect: no errors printed
npm test                   # expect: "Test Files 6 passed", "Tests 87 passed"
npm run tally:check        # needs Tally open; expect: ping reachable, pull masters ... , reconcile 0 mismatches
npm run backup             # expect: "Backup written: ...dump"
npm run backup:verify      # expect: "Backup matches the live database."
```

| ID | Check | Expected |
|---|---|---|
| 1.1 | `npm run typecheck` | prints nothing, returns to prompt |
| 1.2 | `npm test` | 87 tests pass, 0 fail (runs on its own database `stylo7_test`, never touching real data; ~15 s) |
| 1.3 | `npm run tally:check` | `ping` shows `"reachable":true,"companyLoaded":true`; `reconcile` shows `stockMismatches:0,partyMismatches:0` |
| 1.4 | `npm run backup` | a new file in `backups\` plus a `.sha256` |
| 1.5 | `npm run backup:verify` | `Backup matches the live database.` |
| 1.6 | **Admin > Data checks** in the browser, **before you create any document** | all 32 checks show a green **pass** |

What the 87 tests cover, in short: importer vs dataset checks; stock and GST maths; every voucher kind; stock never negative (including concurrent sales); returns limits; production and BOM variance; Tally connector (down, lost reply, rejection, dead-letter, reconcile, direct entries pulled in); security (lockout, password rules, revoked sessions, roles); backup and restore.

---

## 2. Part A: Sign-in, security and roles (20 minutes)

| ID | Do | Expect |
|---|---|---|
| **A1** | Open http://localhost:4000. Try username `admin` with a **wrong** password. | Red message: *Invalid username or password, or the account is temporarily locked*. |
| **A2** | Try a username that does not exist (`nobody`) with any password. | **The same message** as A1 (the app must not reveal which usernames exist). |
| **A3** | Sign in as `admin` with the password you were given / `admin123`. | You are taken to a **Change password** screen with the text *You must choose a new password before continuing*. You cannot open any other page. |
| **A4** | Change password with: current correct, new = `short1`, repeat `short1`. | Error: *Password must be at least 10 characters*. |
| **A5** | New = `onlyletterslong`. | Error about needing **letters and numbers**. |
| **A6** | New = `Password123`. | Error: *too common*. |
| **A7** | New and repeat do not match. | Error: *The new passwords do not match*. |
| **A8** | New = your real strong password (e.g. `Blue-Harbour-4417`), repeated. | Dashboard opens. Write the password down safely. |
| **A9** | Click **Sign out** (bottom of the left menu), then sign in with the **old** password. | Fails (it is no longer valid). Sign in with the new one: works. |
| **A10** | **Lockout:** sign out. Enter a wrong password for a **real** account **5 times** (use the `store` account, not `admin`). Then enter its **correct** old password. | Still refused. (Locked for 15 minutes. This is intended.) |
| **A11** | Sign in as admin: **Admin > Users**. | The locked user shows a red **locked** badge. Click **Set password**, type a temporary password such as `Temp-Counter-2026` (it must not contain the username). The lock disappears; the user now shows **must change password**. |
| **A12** | **Admin > Users > Add user**: username `t_sales`, role `sales`, password `weak`. | Rejected (password too weak). |
| **A13** | Same with password `Temp-Sales-2026`. | Created. Do the same for `t_store` (role `store`) and `t_accounts` (role `accounts`) with `Temp-Store-2026` / `Temp-Accounts-2026`. |
| **A14** | In the private window, sign in as `t_sales`. Change the password to `Sales-Desk-2026x`. | Works; Dashboard opens. The left menu has **no Admin** item. |
| **A15** | As `t_sales`, open **Admin** by typing http://localhost:4000/admin in the address bar. | You are bounced to the Dashboard. |
| **A16** | In the first window (admin) go to **Admin > Users** and click **Disable** on `t_sales`. In the private window, click any menu item. | Within a second the session ends: you are sent to the sign-in page. Re-enable later. |
| **A17** | As admin, try to **Disable** your own `admin` account while it is the only admin. | Refused: *Cannot remove or disable the last active admin*. |
| **A18** | Sign in again as `t_sales` (after re-enabling and setting a password in A16/A11 style; set a new temporary password and change it again). | Works. |

**Role checks (do these as each role; the buttons that you should not have are simply missing or give a clear message):**

| ID | Signed in as | Try | Expect |
|---|---|---|---|
| **A19** | `t_sales` | Open **Sales**: **New Sales** is there. Open **Purchases**: no **New Purchase** button. | as stated |
| **A20** | `t_store` | **Items & Stock**: **New item** is there. **Sales**: no **New Sales** button. **Production**: you can create orders. | as stated |
| **A21** | `t_accounts` | **Tally Sync**: the action buttons (Pull masters, Push, Send, Reconcile, Pull vouchers) are visible. **Items**: no **New item**. | as stated |
| **A22** | `t_sales` | After Part F exists, open **Purchases** and click a purchase made by `t_store`. | The detail opens, but there is **no Cancel button** for sales. (The server also refuses it: tested in 1.2.) |

---

## 3. Part B: Dashboard (5 minutes)

Sign in as admin.

| ID | Do | Expect |
|---|---|---|
| **B1** | Open **Dashboard**. | Eight tiles load without errors: Finished goods value, Raw material value, Low-stock items (**4**), Sales last 30 days, Receivables, Payables, Items tracked (**327**), Tally outbox. |
| **B2** | Look at the charts. | *Sales vs purchases by month* shows six months (2025-04 to 2025-09). *Receivables ageing* shows five buckets. *Sales by category* shows Lower, Shorts, Capri. |
| **B3** | Click **view report** under Low-stock items. | Reports page opens. |
| **B4** | Click the Tally outbox tile's link. | Tally Sync page opens. |

---

## 4. Part C: Items and stock (15 minutes)

| ID | Do | Expect |
|---|---|---|
| **C1** | **Items & Stock**: search `Lower Sport XL`. | Rows for the Lower, Sport, XL items in all five colours. `DM-0060` (Grey) shows stock 270. |
| **C2** | Clear the search. Set **Category = Capri**, **Style = Relaxed**, **Size = M**, **Colour = Maroon**. | Exactly **1** item. Reset the filters. |
| **C3** | Tick **Low stock only**. | **4** items, each marked with an amber **low** badge. |
| **C4** | Click `DM-0060`. | A window shows stock, std cost, selling rate (**218**), HSN **6103**, GST **5%**, and a **stock ledger** table. The **top row's Balance equals the stock shown above**. |
| **C5** | Click `DM-0019` (a finished item). | It also shows a **Bill of materials** with **5 components** and a cost per piece. |
| **C6** | Click **Export Excel**. | `stock.xlsx` downloads. Open it: about 328 rows, columns item_id, name, category, ... value, hsn, gst_rate. Row for `DM-0060` matches the screen. |
| **C7** | Sign in as `t_store` (private window) > **New item**: name `Demo IMS Test Jogger`, unit `pcs`, category `Lower`, stock group `Lower - Sport`, HSN `6103`, GST `5`, std cost `150`, selling rate `300`, reorder level `10`. **Create item**. | Item is created with the next code (`DM-0328` the first time). Search for it: stock **0**. |
| **C8** | Try to create an item with HSN `61`. | Rejected (HSN must be 4-8 digits). |

---

## 5. Part D: Parties and GSTIN (15 minutes)

| ID | Do | Expect |
|---|---|---|
| **D1** | **Parties**: tab **Customer**. | About 90 customers. `Demo Customer 004` shows state **27 · Maharashtra**, GSTIN **missing**, credit days 30, a non-zero Outstanding. |
| **D2** | Tab **Supplier**, search `001`. | `Demo Supplier 001`. |
| **D3** | **New customer**: name `Demo IMS Test Traders`, GSTIN `24AAPFU0939F1ZA` (a deliberately **wrong** check character), press **Validate**. | Red: *Invalid: Checksum mismatch*. |
| **D4** | Change the GSTIN to `24AAPFU0939F1Z1` (valid test number) > **Validate**. | Green: *Valid GSTIN · state 24*, and the **State** dropdown switches to 24 · Gujarat. |
| **D5** | Credit days `20`, **Save**. | Customer created. In the list it shows state **24 · Gujarat** and the GSTIN. |
| **D6** | Open **GST > Missing GSTIN**. | The new customer is **not** in the list (all the demo customers are). |
| **D7** | Click a demo customer, add GSTIN `27AABCS1234D1ZV` (valid test number) and save. | Saved; state stays 27. Row now shows the GSTIN. |

> The GSTINs above are made-up test numbers that satisfy the format and check digit; they are not registered businesses.

---

## 6. Part E: Sales with GST (30 minutes)

Write down before starting: stock of `DM-0060` (call it **S0**, 270) and `Demo Customer 004` outstanding (**O0**, 36,622.95).

| ID | Do | Expect |
|---|---|---|
| **E1** | **Sales > New Sales**. Date **31-08-2025**. Customer **Demo Customer 004**. Narration `IMS test`. Add item `Demo Lower Sport XL Grey`. Set **qty 10**, **rate 200**. | The line shows amount 2,000.00. Footer: *Taxable ₹ 2,000.00*. |
| **E2** | **Save Sales**. | Green banner: **taxable ₹2,000.00, GST ₹100.00, total ₹2,100.00. Queued for Tally.** The list shows a new `S7-SAL-0000nn` with status **pending** (then **sent** within ~30 s). |
| **E3** | Click the new row. | Line shows **CGST 50.00, SGST 50.00, IGST 0.00, GST 5%**, HSN 6103. *Ledger postings*: Customer debit 2,100; Sales credit 2,000; Output Tax credit 100. Place of supply **27**. |
| **E4** | **Items & Stock > DM-0060**. | Stock is **S0 - 10**. Top stock-ledger row is the new sale (-10), voucher type Sales. |
| **E5** | **Outstanding > Receivable**, find Demo Customer 004 in the ageing. | Total is **O0 + 2,100**. In *Open bills* the new bill shows original 2,100, remaining 2,100, due date = **31-08-2025 + 30 days = 30-09-2025**. |
| **E6 Inter-state** | New Sales, date 31-08-2025, customer **Demo Customer 007** (state 24), 5 x `DM-0060` at 200. Save. Open it. | GST ₹50. The line shows **CGST 0, SGST 0, IGST 50.00**. Place of supply **24**. |
| **E7 Oversell** | New Sales with 500 x `DM-0060`. | While typing: a red *only N in stock* badge. The **Save** button stays disabled. |
| **E8** | Prove the server also blocks it: it cannot be bypassed from the screen, so this one is covered by the automated test (1.2). | (no action) |
| **E9 Credit note** | **Sales > Credit Note tab > New Credit Note**. Customer Demo Customer 004. **Against invoice**: pick the 2,100.00 invoice from E2. Add `DM-0060` **qty 4 at 200**. Save. | Created: taxable 800, GST 40, total 840. Stock of DM-0060 rises by **4**. The invoice's bill remaining becomes **1,260** (2,100 - 840). |
| **E10 Return limit** | Another credit note against the same invoice for **7** pieces (only 6 left to return). | Error: *Return qty ... exceeds invoiced balance*. Nothing is saved. |
| **E11 Order** | **Sales Order tab > New Sales Order**. Customer 004, due date 15-09-2025, 3 x `DM-0060` at 218. Save. | Created. **Stock of DM-0060 does not change.** Opening it shows no ledger postings. Status goes to **sent**. |
| **E12 Cancel (unsent)** | Create any small sale and **immediately** open it. If status is still **pending/failed**, click **Cancel voucher**. | The voucher becomes *cancelled*; its stock effect disappears and its bill is removed. (If it already says **sent** the Cancel button is correctly **absent**: Tally already has it; both outcomes pass.) |
| **E13 Preview** | Open any IMS sales document > **Preview Tally XML**. | A new tab shows the XML including `REMOTEID="S7-SAL-..."`, the party name, quantities and amounts. |
| **E14 Export** | **Sales > Export register**. | `sales-register.xlsx` downloads with your documents. |

---

## 7. Part F: Purchases (15 minutes)

Sign in as `admin` (or `t_store`). Note stock of `DM-0001` (**F0**, 8,964).

| ID | Do | Expect |
|---|---|---|
| **F1** | **Purchases > New Purchase**. Date 31-08-2025, supplier **Demo Supplier 001**, add `Demo Fabric 01`, qty **100**, rate **94**, narration `IMS test`. Save. | Banner: taxable 9,400, GST 470, total 9,870. |
| **F2** | Open it. | Lines show CGST 235 / SGST 235 (same state). Postings: Supplier **credit** 9,870; Purchases debit 9,400; Input Tax debit 470. |
| **F3** | **Items > DM-0001**. | Stock is **F0 + 100**. |
| **F4** | **Outstanding > Payable**. | Demo Supplier 001's payable increased by 9,870; a new bill appears. |
| **F5 Debit note** | **Debit Note tab > New Debit Note**, supplier 001, against the F1 invoice, `Demo Fabric 01` qty **20** at 94. Save. | Created (taxable 1,880, GST 94, total 1,974). Stock of DM-0001 falls by **20**. The bill's remaining falls to **7,896**. |
| **F6 Order** | **Purchase Order tab**: 50 x `Demo Fabric 01` at 94, due 15-09-2025. | Stock unchanged. |
| **F7 Role** | Sign in as `t_sales`, open **Purchases** and click the F1 purchase. | Detail opens; **no Cancel button** is offered to the sales role. |

---

## 8. Part G: Outstanding and ageing (10 minutes)

| ID | Do | Expect |
|---|---|---|
| **G1** | **Outstanding > Receivable**. | A party-wise table (Not due / 1-30 / 31-60 / 61-90 / 90+ / Total). The biggest rows include Demo Customer 042 (~48,338 overdue-related). |
| **G2** | Open bills: choose **Overdue**. | Only overdue bills, each with a day count. Switch to **Not yet due**. |
| **G3** | Tab **Payable**. | Supplier ageing and bills. |
| **G4** | **Export Excel**. | `outstanding.xlsx` with columns bill_reference, party_name, bill_kind, dates, original_total, remaining, status, days_overdue. Sum of `remaining` for Receivable matches the **Receivables** tile on the Dashboard (±₹1). |

---

## 9. Part H: Production (25 minutes)

Sign in as `admin` or `t_store`. Use finished item **`Demo Lower Everyday S Navy` (`DM-0019`)**. Note its stock (**P0**, 495) and the stock of its components.

| ID | Do | Expect |
|---|---|---|
| **H1** | **Production > BOM**: search `Lower Everyday S Navy`, pick it. | **5 components** with quantity per piece, std cost, in-stock quantity; *Cost per piece at standard cost* shown. |
| **H2** | **Orders**: pick the same item, quantity **20**, **Create order**. | Green *Production order created*. Under the form: *Material required for 20: ...* with no *short* warnings. |
| **H3** | Set *Completion date* to **31-08-2025** and press **Complete** on the new order. | Message *completed (BOM consumed, stock journal queued for Tally)*. |
| **H4** | **Items**: check `DM-0019` and its components. | `DM-0019` is **P0 + 20**. Each component fell by *(qty per piece x 20)*, e.g. a component at 1.2 per piece fell by 24. |
| **H5** | Press **Variance** on the completed order. | All variances are **0** (BOM followed), net variance ₹0. |
| **H6** | *Variance with real differences* (using more or less material than the BOM) cannot be entered on this screen, which completes orders exactly by the BOM. It is covered by the automated tests (1.2), including the 4-versus-5 component case in the dataset. | (no action) |
| **H7 Shortage** | Create an order of **1,000,000** pieces. | The *Material required* line shows **⚠ short** on components. **Complete** is refused with *Insufficient stock*. Cancel the order (button **Cancel**). |
| **H8 Job work** | **Job work** tab: supplier *Demo Supplier 001*, date 31-08-2025, add `Demo Fabric 01`, qty **3**, **Create Material Out**. | Banner *Material Out S7-MO-... created*. Stock of DM-0001 falls by **3**. The *Job-work issues* list shows it with Tally status. |
| **H9 WIP / scrap** | **WIP & scrap** tab: consume `Demo Fabric 01` qty 2 and produce `Demo Lower Everyday S Navy` qty 1, date 31-08-2025, **Post stock journal**. | *Stock Journal S7-SJ-... created*. Stock moves accordingly. |
| **H10 Block** | Stock journal consuming **1,000,000** of any item. | Refused (insufficient stock). Nothing changes. |

---

## 10. Part I: GST pages (15 minutes)

Set the date range at the top to **31-08-2025 to 31-08-2025** (isolates exactly your own test documents).

| ID | Do | Expect |
|---|---|---|
| **I1** | **GST > Summary**. | *Output tax* tile and a single **5%** row in *Outward supplies by rate*. (The totals include only your own documents, because the demo history has no vouchers on this date.) |
| **I2** | Open the **Register** tab (*Outward*) and add up its CGST, SGST and IGST columns, counting credit-note rows as negative. | The sums equal the CGST / SGST / IGST of the **Summary** outward row (± 0.02). Your E2 sale shows **50 / 50 / 0**, E6 shows **0 / 0 / 50**, the credit note E9 **20 / 20 / 0**. |
| **I3** | *Inward* register and the *Input tax credit* tile. | Same equality for inward: your purchase **235 / 235** less the debit note **47 / 47** are included. |
| **I4** | **Net GST payable** = output - input. | Matches the tile (it can be negative when input is larger). |
| **I5** | **HSN summary** tab. | HSN **6103** row with unit pcs, 5%, quantity (net of returns), taxable and tax values. |
| **I6** | **Register** tab: *Outward* then *Inward*. | Each voucher on its own row with GSTIN (blank for demo parties), place of supply (27 or 24), taxable, CGST, SGST, IGST. Credit notes and debit notes appear as rows too. |
| **I7** | **Export summary**, and Register **Excel**. | Files download and open; the numbers equal the screen. |
| **I8** | Change the range to **01-04-2025 to 30-09-2025**. | Totals now include the whole demo history: outward taxable about ₹34 lakh at 5%. |

---

## 11. Part J: Reports (10 minutes)

| ID | Do | Expect |
|---|---|---|
| **J1** | **Reports > Sales analysis**, Group by **category**, range 01-04-2025 to 30-09-2025. | Bars for Lower, Shorts, Capri (about ₹11 lakh each). Switch to **style**, **size**, **colour**: bars change; no errors. |
| **J2** | **Stock by category**. | One row per category with item count, quantity, value, low-stock count. Raw Material and WIP rows exist. |
| **J3** | **Low stock**. | At least the 4 items from C3, each with *In stock* at or under *Reorder at*. |
| **J4** | **Slow movers**. | A list of finished goods with stock but no sale in 90 days (may be empty or short). |
| **J5** | **Export register** button. | Excel opens. |

---

## 12. Part K: Tally connection, sync and reconciliation (60 minutes)

**This is the most important part.** Keep TallyPrime open on the company.

### K-1 Connection and masters
| ID | Do | Expect |
|---|---|---|
| **K1** | **Tally Sync**. | *Connection* card: **Connected**, URL `http://localhost:9000`, company name shown. *Company*: GST mode `demo`. |
| **K2** | Click **Pull masters from Tally**. | Message like *0 new items, 0 new ledgers (N items and M ledgers already known)*. Nothing duplicated. Click again: still 0 new. |
| **K3** | Click **Reconcile with Tally**. | *Reconciled 3xx items and 14x parties: 0 stock and 0 party differences.* The *Reconciliation result* card shows *All stock matches* and *All balances match*. Card *Last reconcile* shows **Matched**. |

### K-2 Sending IMS documents to Tally
| ID | Do | Expect |
|---|---|---|
| **K4** | In **Outbox** tab, find the documents from Parts E, F, H. | Statuses **sent** (or **pending** if the 30 s timer has not run). Press **Send queued vouchers now** if any are pending. All become **sent**. |
| **K5** | **Prove it in Tally.** In Tally: **Gateway of Tally > Day Book**, press **F2** and set the date **31-Aug-2025**. | You see your documents: Sales to Demo Customer 004 (amount **2,100.00** including tax, narration *IMS test*), Sales to Demo Customer 007, the credit note, the purchase, the debit note, the sales order, the stock journals, the material-out. Tally shows its **own invoice numbers** (e.g. 572, 573); that is normal: the IMS number (`S7-SAL-...`) is stored in Tally's *Reference* field. |
| **K6** | In Tally open the E2 sale (Enter on it). | Stock item `Demo Lower Sport XL Grey`, 10 pcs @ 200; Demo Domestic Sales credit 2,000; **Demo Output Tax 100**; Demo Customer 004 debit 2,100 with a **New Ref** bill. |
| **K7** | Back in the IMS: **Reconcile with Tally**. | **0 and 0 differences** again. This proves stock and party balances are equal on both sides after your tests. |

### K-3 Failure and recovery
| ID | Do | Expect |
|---|---|---|
| **K8 Bad date** | In IMS create a sale with the **default date (today)**, narration `IMS test wrong date`. Press **Send queued vouchers now**. | Outbox: status **failed**, red message about **Educational mode ... date**. Tries counter increases on each retry. |
| **K9** | Cancel that failed sale in the IMS (open it > **Cancel voucher**). | Cancelled; leaves the Outbox. Stock restored. |
| **K10 Tally closed** | Close **TallyPrime** completely. In IMS create a sale dated 31-08-2025, narration `IMS test tally down`. Reload Tally Sync. | *Connection*: **Not reachable** with a red hint. The new sale is **pending** (not failed), retry count rises slowly. You can still work. Try **Cancel voucher** on it: allowed (not yet in Tally). Create a second one and leave it. |
| **K11 Recovery** | Reopen Tally and the company. In the IMS press **Send queued vouchers now**. | The second sale becomes **sent** and appears in Tally's Day Book. Nothing was lost and nothing is duplicated. |
| **K12 Unknown party** | **Parties > New customer** `Demo IMS Test Traders 2` (state 27). Immediately create a 31-08-2025 sale to it and press **Send queued vouchers now**. | **failed** with *Ledger 'Demo IMS Test Traders 2' does not exist*. |
| **K13** | Click **Push new masters**, then **Retry** on that outbox row. | Message *Pushed 1 ledgers ...*; the row turns **sent**. In Tally: **Gateway > Display > Account Books > Ledger** now lists the new customer under Sundry Debtors. |
| **K14 New item** | Create item `Demo IMS Test Jogger 2` (C7 style). **Push new masters**. | In Tally, **Stock Items** lists it. |

### K-4 Bringing Tally changes into the IMS
| ID | Do | Expect |
|---|---|---|
| **K15 Receipt** | In Tally: **Gateway > Vouchers**, press **F6 (Receipt)**, change the date with **F2** to 31-Aug-2025. **Account:** *Demo Settlement Bank*. **Particulars:** *Demo Customer 004*, amount **500**, bill allocation **Agst Ref** choosing the E2 invoice (`S7-SAL-...`). Narration `IMS test receipt`. Accept. | Tally saves it. |
| **K16** | In the IMS: **Tally Sync > Pull vouchers entered in Tally**. | Message *Scanned N Tally vouchers: **1 new imported (1 Receipt)**, ... 1 bill settlements applied*. |
| **K17** | **Outstanding > Receivable**, the E2 invoice. | Remaining is **500 lower** than before (e.g. 1,260 - 500 = **760**). Customer 004's ageing total fell by 500. |
| **K18** | Click **Reconcile with Tally**. | 0 and 0 differences (the IMS now knows the receipt). |
| **K19** | Press **Pull vouchers** again. | **0 new imported**. Idempotent: nothing duplicated. |
| **K20 Sale in Tally** | In Tally: **F8 (Sales)**, date 31-Aug-2025, party *Demo Customer 004*. Add the stock item `Demo Lower Sport XL Grey` qty **2** rate **218** (sales ledger *Demo Domestic Sales*), then add the ledger line *Demo Output Tax* **21.80**. Total must be 457.80. Narration `IMS test tally-entered sale`. (If Tally opens the voucher in accounting-invoice mode, press Ctrl+H to switch to item-invoice mode.) | Saved in Tally. |
| **K21** | In the IMS press **Reconcile with Tally** *before* pulling. | Shows a **stock difference of 2** for DM-0060 (the IMS still has 2 more) and **1 party difference of 457.80** for Demo Customer 004. This proves reconcile catches drift. |
| **K22** | **Pull vouchers entered in Tally**. | *1 new imported (1 Sales)*. |
| **K23** | Check **Sales** list, then `DM-0060` stock, then **GST register**. | A new `TLY-SALE-...` sales row for 436 + 21.80 = **457.80**; DM-0060 stock fell by 2; the register shows it with CGST 10.90 / SGST 10.90. Outstanding gained a new bill. |
| **K24** | **Reconcile**. | 0 and 0. |
| **K25 Stock journal in Tally** | In Tally key a **Stock Journal** (Alt+F7) consuming 1 mtr of Demo Fabric 01 and producing 1 pc of Demo Lower Everyday S Navy, 31-Aug-2025. Then **Pull vouchers**. | *1 new imported (1 Stock Journal)*. Stock of both items moved accordingly in the IMS; Reconcile 0. |
| **K26 Unknown item safety** | In Tally create a new stock item `Demo Tally Only Test` (under Fabric, unit mtr) and key a purchase/stock journal using it. In the IMS **Pull vouchers** (before **Pull masters**). | A warning: *skipped: item(s) not in IMS (pull masters first)*. Nothing half-imported. |
| **K27** | **Pull masters**, then **Pull vouchers**. | Item arrives; the voucher imports; Reconcile 0. |

### K-5 Log and settings
| ID | Do | Expect |
|---|---|---|
| **K28** | **Tally Sync > Log tab**. | Recent ping/push/pull/reconcile entries with green *ok* badges; failures in red with the message. |
| **K29** | As **admin**, **Tally Sync > Settings** tab. | URL, company, tax mode, ledger names (Demo Domestic Sales, Demo Output Tax, ...). **Do not change them**; just confirm they are shown. As `t_accounts` the Settings tab is not visible. |

---

## 13. Part L: Administration (10 minutes)

| ID | Do | Expect |
|---|---|---|
| **L1** | **Admin > Audit log**. | Your actions in order: logins, *login-failed* entries (from A1/A10), creates, *tally-sync*, *tally-pull*, *password-changed*. |
| **L2** | **Admin > Company**. | Company name, **home state code 27**, GSTIN. Do not change the state code (it drives GST). |
| **L3** | **Admin > Data checks**. | Runs and lists the checks. Before you created any documents all pass; **after** your tests several (row counts, closing stock vs snapshot, ledger balances) show FAIL, which is correct because the IMS now holds your extra documents. |
| **L4** | Try **Reload demo dataset** but **type something other than** `WIPE ALL DATA` in the prompt. | Nothing happens. (**Do not** type the phrase now.) |

---

## 14. Part M: Backup and restore (10 minutes)

| ID | Do | Expect |
|---|---|---|
| **M1** | `npm run backup`. | New `.dump` + `.sha256` in `D:\STYL07\app\backups`. |
| **M2** | `npm run backup:verify`. | Restores into a scratch database and reports row counts; ends with *Backup matches the live database.* if nothing changed since the backup. |
| **M3** | `npm run restore -- backups\<file>.dump` (use the newest file). | *Restored into 'stylo7_restore'* with row counts. The live database is untouched. |
| **M4** | `npm run restore -- backups\<file>.dump --target stylo7` | Refused: *Refusing to overwrite the live database*. |
| **M5** | Open the `.dump` in Notepad, add a letter at the end, save as a copy `tampered.dump` together with a copy of the `.sha256` renamed to `tampered.dump.sha256`, then restore the copy. | Refused: *Checksum mismatch*. |
| **M6** | Scheduled backup (if you ran `schedule-backup.ps1`): `Get-ScheduledTask Stylo7-IMS-Backup`. | Task exists, State *Ready*. (Run it once: `Start-ScheduledTask Stylo7-IMS-Backup`, a new dump appears.) |
| **M7** | Drop the scratch restore database: `psql -U postgres -c "drop database stylo7_restore"` | Cleans up M3. |

---

## 15. Part N: Windows service (15 minutes)

| ID | Do | Expect |
|---|---|---|
| **N1** | `Get-Service stylo7ims.exe` | Status **Running**, start type **Automatic**. |
| **N2** | Open http://localhost:4000/api/health. | `{"ok":true}`. |
| **N3** | *Restart test* (admin PowerShell): `Restart-Service stylo7ims.exe`, then reload the page after ~5 s. | Back; you are still signed in (the token stays valid). |
| **N4** | *Crash test*: in an **administrator** PowerShell run the command shown below this table, then reload the page. | Within about **3 seconds** the site is back by itself. |
| **N5** | *Reboot test:* restart Windows, **do not** sign in to anything, from another device or after signing in open http://localhost:4000. | The IMS answers without anyone having started it. (Tally must be opened again; the IMS then reconnects by itself, and queued vouchers go out.) |
| **N6** | Look at `server\dist\daemon\stylo7ims.out.log`. | JSON log lines of requests; no repeating errors. |

Crash-test command for **N4** (administrator PowerShell):

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'dist.index.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

---

## 16. Cleanup and reset

The tests leave data behind in both systems. Decide:

**Option 1: leave it.** Fine for continuing to experiment. Everything stays consistent (Reconcile = 0).

**Option 2: clean up the test data in Tally and in the IMS (recommended before real use):**
1. **In Tally:** Day Book for 31-Aug-2025 (and 1-Sep if used): delete every voucher whose narration contains *IMS test* or *live ... test*, using **Alt+D** on each. Then in *Alter* delete the test masters: items `Demo IMS Test Jogger`, `Demo IMS Test Jogger 2`, `Demo Live Test Jogger`, `Demo Tally Only Test`; ledgers `Demo IMS Test Traders`, `Demo IMS Test Traders 2`, `Demo Live Test Customer`.
2. **Stop the service:** `Stop-Service stylo7ims.exe` (admin).
3. **Reset the IMS database to the original demo data:**
   ```powershell
   cd D:\STYL07\app
   npm run import -- --force
   ```
   (wipes IMS documents; expect *all 32 checks passed*; this also resets the `S7-` numbering).
4. `Start-Service stylo7ims.exe`. Then in the IMS: **Pull masters**, **Reconcile**: **0 and 0 differences** confirms Tally and the IMS are back in step.
5. **Users:** the reset keeps your users. Disable or delete the `t_...` test users in *Admin > Users* (disable; accounts cannot be deleted from the screen).

> **Do step 1 before step 3.** If the IMS is reset while Tally still has the test vouchers, reconcile will show differences and the next *Pull vouchers* would re-import the test vouchers.

---

## 17. Quick pass/fail summary

| Area | Tests | Pass when |
|---|---|---|
| Automated | 1.1 to 1.5 | all green, 87 tests pass |
| Security & roles | A1 to A22 | wrong passwords rejected, lockout works, forced change works, roles limit actions |
| Dashboard | B1 to B4 | tiles and charts load |
| Items & stock | C1 to C8 | filters, ledger, export, new item |
| Parties & GSTIN | D1 to D7 | valid/invalid GSTIN handled; state set |
| Sales & GST | E1 to E14 | CGST+SGST vs IGST right; stock, bills, returns, orders correct |
| Purchases | F1 to F7 | stock in, payables, debit note |
| Outstanding | G1 to G4 | ageing and export agree with Dashboard |
| Production | H1 to H10 | BOM consumed, variance 0, shortages blocked, job work, journals |
| GST | I1 to I8 | totals equal the sum of documents |
| Reports | J1 to J5 | all load and export |
| Tally | K1 to K29 | sent, visible in Tally, **Reconcile 0/0** after every step, failures recover, Tally entries come in |
| Admin | L1 to L4 | audit trail, settings protected |
| Backup | M1 to M7 | backup, verify, restore, tamper detection |
| Service | N1 to N6 | auto-start, auto-restart |

**The three tests that matter most:** **K7** (Reconcile 0/0 after IMS-to-Tally), **K24** (Reconcile 0/0 after Tally-to-IMS), and **K11** (nothing lost or duplicated after Tally was closed). If those pass, the core promise of the system holds.

If a test fails: note the ID, what you did, the exact message, and the time. Then check *Tally Sync > Log*, *Admin > Audit log* and `server\dist\daemon\stylo7ims.err.log`, and send those with the note.


---

## Part 2: what changed in the hardening release, and how to test it

**First, install it (once):** double-click `D:\STYL07\app\DEPLOY-NEW-VERSION.cmd`. It takes a verified backup, builds, upgrades the database (with a second backup), restarts the service after one Windows "Yes", and checks the health URL. Red text means nothing was changed.

| # | Do this | Expected |
|---|---|---|
| 1 | `npm run dataset:verify` | "Dataset identical to the pristine copy (41 files)" |
| 2 | `npm test` | 7 files, 107 tests passed |
| 3 | Sign in as `test.store`, open **Stock history** | Every movement newest first with running balance, no edit/delete anywhere |
| 4 | **Items & Stock** > product > **Adjust stock**: remove 2, reason Damaged | Preview "from N to N-2"; 99999 refused; saved line shows reason + user |
| 5 | Sign in as `test.sales` | Stock history visible, no Adjust stock button |
| 6 | As sales: create a sale (date 08/31/2025, narration `IMS test ...`), wait until **sent**, then **Cancel voucher** with a reason | Dialog warns it will be deleted in Tally; status **cancelled**; history shows Sale and Cancelled (reversal) |
| 7 | As accounts: Tally Sync > Send queued vouchers now, then Reconcile | A "Delete in Tally" row is sent; **0 stock, 0 party differences** |
| 8 | In Tally edit the quantity of an IMS sale (Day Book > open voucher > change qty > accept), then Tally Sync > Pull | Old version cancelled with a reversal, new version imported ("edited" counter), Reconcile 0/0 |
| 9 | In Tally delete a *test* voucher, then Pull | The IMS copy becomes cancelled ("Deleted in Tally") with a reversal line |
| 10 | Double-click Save on a new sale (or press Save, then F5 and Save the same window again) | Only one document exists |
| 11 | `npm run test-cleanup` | ALL CLEAN; demo data restored; `npm run dataset:verify` still identical |

The full step-by-step story version is `STORY-TEST-GUIDE.pdf` (Chapter 8) and the click-to-copy version is `TEST-GUIDE-SIMPLE.html` (Mission 15B). Module status is tracked in `MODULES.md`.
