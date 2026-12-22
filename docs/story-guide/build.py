import os, re, subprocess, sys, io
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from content import build, LOGINS
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4

CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
OUT = r'D:\STYL07\app\STORY-TEST-GUIDE.pdf'
TMP_HTML = os.path.join(BASE, 'guide.html')
RAW_PDF = os.path.join(BASE, 'raw.pdf')

def front(d, pages):
    cast = [('Meera', 'the owner', 'administrator'), ('Rahul', 'the salesman', 'sales role'), ('Sunita', 'the storekeeper', 'store role'), ('Arjun', 'the accountant', 'accounts role')]
    cover = ('<section class="cover"><div class="brand">Stylo7 inventory system</div><h1>The Stylo7<br>Story Day</h1>'
             '<div class="sub">A story-mode guide to testing the whole system, from the first sign-in to the last clean-up. No technical knowledge needed.</div>'
             '<div class="cast">' + ''.join(f'<div><b>{n}</b>{j}<br>{r}</div>' for n, j, r in cast) + '</div>'
             '<div class="foot">Four people &middot; one working day &middot; every screen &middot; Sunday 31 August 2025</div></section>')
    welcome = ('<section class="front"><h1>Welcome</h1>'
        '<p class="big">You are about to test a complete business system, and you do not need to be a computer person to do it. '
        'You will not "test software". You will <b>live one working day</b> at an apparel company called Stylo7, in the shoes of four people: the owner, a salesman, a storekeeper and an accountant. '
        'Each person does their real job. While they do, you check that the screen shows exactly what this guide says it should.</p>'
        '<h2>How every step looks</h2><div class="box legend">'
        '<div><span class="tickbox"></span><b>3.4</b> &nbsp; The step number and a tick box. Tick the box when the step is done and what you saw matched.</div>'
        '<div><b>What to do.</b> The big line of text. It says exactly what to click or type. ' + K('Grey boxes like this') + ' are text to copy and paste exactly. ' + U('Yellow words') + ' are the names of buttons, boxes and menus as they appear on the screen.</div>'
        '<div class="see"><span class="tag">You should see</span>What the screen must show after the step. If it matches, tick the box.</div>'
        '<div class="tip"><span class="tag">Tip</span>A helpful explanation, never a step.</div>'
        '<div class="warn"><span class="tag">If it looks different</span>What to do when the screen does not match.</div>'
        '<div class="story small"><span class="tag">The story</span>The little story that tells you whose job it is and why.</div></div>'
        '<h2>What you need</h2><ul class="plain"><li>This computer, with <b>TallyPrime</b> (the accounting program) and a web browser (Chrome or Edge).</li>'
        '<li>This guide on a second screen, a tablet, or printed. Printed is nice: you can tick the boxes with a pen.</li>'
        '<li>About <b>five hours</b>. You can stop after any chapter and carry on later; the chapters list how long each takes.</li>'
        '<li>The four ready-made logins on the next page. <b>They never ask you to change the password.</b></li></ul>'
        '<h2>Is it safe?</h2><div class="box">Yes. Everything you create is marked with the words <i>IMS test</i> and the date 31 August 2025. '
        'The last chapter removes all of it from the accounting program and from the stock program with one command. Nothing real is touched. '
        'You cannot break anything by following the guide; if a step goes wrong, stop and write down the step number.</div>'
        '<h2>How long does each chapter take?</h2><table class="num2"><tr><th>Chapter</th><th>Who</th><th>What happens</th><th>About</th></tr>'
        '<tr><td>0</td><td>You</td><td>Switch things on, check clean</td><td>10 min</td></tr>'
        '<tr><td>1</td><td>Meera (admin)</td><td>Morning round: health, people, data checks</td><td>20 min</td></tr>'
        '<tr><td>2</td><td>Sunita (store)</td><td>Find stock, add a new product</td><td>25 min</td></tr>'
        '<tr><td>3</td><td>Rahul (sales)</td><td>Sales, tax, orders, returns, new customer</td><td>45 min</td></tr>'
        '<tr><td>4</td><td>Sunita (store)</td><td>Purchases, production, job work</td><td>45 min</td></tr>'
        '<tr><td>5</td><td>Arjun (accounts)</td><td>Tally sync, reconcile, payments, tax, reports</td><td>60 min</td></tr>'
        '<tr><td>6</td><td>Meera (admin)</td><td>New person, passwords, locking, access</td><td>30 min</td></tr>'
        '<tr><td>7</td><td>Meera (admin)</td><td>Backup and health check</td><td>10 min</td></tr>'
        '<tr><td>8</td><td>Sunita, Rahul, Arjun</td><td>History book, stock correction, cancel after Tally, safety nets</td><td>40 min</td></tr>'
        '<tr><td>9</td><td>You</td><td>Closing: clean-up and proof</td><td>15 min</td></tr></table></section>')
    team = ('<section class="front"><h1>Meet the team</h1>'
        '<p>The system has four kinds of users. Each can do some things and not others. Part of the test is to see that <b>each person can do their own job and nothing more</b>.</p>'
        '<table class="team"><tr><th style="width:11%">Person</th><th>Job</th><th style="width:21%">Username</th><th style="width:26%">Password</th><th style="width:9%">Chapters</th></tr>'
        f'<tr><td><b>Meera</b></td><td>Owner. Administrator: adds people, sees everything, changes settings</td><td>{K(LOGINS["admin"][0])}</td><td>{K(LOGINS["admin"][1])}</td><td>1, 6, 7, 9</td></tr>'
        f'<tr><td><b>Rahul</b></td><td>Salesman: customers and sales, orders and returns</td><td>{K(LOGINS["sales"][0])}</td><td>{K(LOGINS["sales"][1])}</td><td>3, 8</td></tr>'
        f'<tr><td><b>Sunita</b></td><td>Storekeeper: products and stock, purchases, production</td><td>{K(LOGINS["store"][0])}</td><td>{K(LOGINS["store"][1])}</td><td>2, 4, 8</td></tr>'
        f'<tr><td><b>Arjun</b></td><td>Accountant: sends and checks everything against Tally, money and tax</td><td>{K(LOGINS["accounts"][0])}</td><td>{K(LOGINS["accounts"][1])}</td><td>5, 8</td></tr></table>'
        '<div class="box"><b>Everyone can look at every screen.</b> The roles only decide who can <i>change</i> things. For example the salesman can make a sale but cannot buy fabric, and nobody except the owner sees the Admin menu.</div>'
        '<h2>About these logins</h2><p>These four logins were made for testing. They already have strong passwords, so the program does <b>not</b> ask you to change them. '
        'The four original logins (<span class="kb">admin</span>, <span class="kb">store</span>, <span class="kb">sales</span>, <span class="kb">accounts</span>) are locked on purpose until their owners choose a new password, because their old passwords were public. You will see this in Chapter 1.</p>'
        '<div class="warnbig"><b>Not secret.</b> Because the passwords are printed in this guide, anyone who has the guide can sign in. When you finish testing for good, remove them with the last command in Chapter 9 (<span class="kb">npm run test-users:remove</span>).</div>'
        '<h2>The company</h2><p>Stylo7 makes and sells apparel: <b>Lower</b> (track pants), <b>Shorts</b> and <b>Capri</b>, in four styles, five sizes and five colours. '
        'It buys fabric and trims from suppliers, makes the garments (the recipe is called a <i>bill of materials</i>), and sells to about ninety customers. The accounting is done in <b>Tally</b>; the stock program talks to Tally all the time.</p>'
        '<table><tr><th>Name you will meet</th><th>What it is</th></tr>'
        '<tr><td>Demo Customer 004</td><td>A customer in the shop\'s own state (27, Maharashtra)</td></tr>'
        '<tr><td>Demo Customer 007</td><td>A customer in another state (24, Gujarat)</td></tr>'
        '<tr><td>Demo Supplier 001</td><td>The fabric supplier</td></tr>'
        '<tr><td>Demo Lower Sport XL Grey</td><td>The product Rahul sells (270 in stock at the start)</td></tr>'
        '<tr><td>Demo Lower Everyday S Navy</td><td>The product the factory makes (495 in stock at the start)</td></tr>'
        '<tr><td>Demo Fabric 01</td><td>Fabric (8,964 metres at the start)</td></tr></table></section>')
    def step(who, job, does, passes, colour):
        h = (f'<div style="border-left:5pt solid {colour};background:#f5f7ff;border-radius:6pt;padding:6pt 11pt;break-inside:avoid">'
             f'<b style="font-size:12pt;color:{colour}">{who}</b> <span style="color:#64748b">{job}</span><div>{does}</div></div>')
        if passes: h += f'<div style="text-align:center;margin:2pt 0;color:#475569;font-size:9.5pt"><b style="font-size:13pt;color:#4f46e5">&darr;</b> &nbsp;{passes}</div>'
        return h
    link = ('<section class="front"><h1>How the four work together</h1>'
        '<p>There is <b>one set of data</b> and four logins. What one person enters, the others see at once; nobody types it a second time.</p>'
        + step('Meera', 'the owner', 'Gives each person a login and a role, and checks the system is healthy.', 'each person can now do their own job', '#4338ca')
        + step('Sunita', 'the storekeeper', 'Checks the stock and adds a new product.', 'the product and the stock are ready to sell', '#0f766e')
        + step('Rahul', 'the salesman', 'Sells to customers and adds a new one. Stock goes down and the customer owes money.', 'the stock is lower, so it is time to buy and make', '#b45309')
        + step('Sunita', 'the storekeeper', 'Buys fabric and makes new pieces. Stock goes up and we owe the supplier.', 'every sale and purchase is waiting to reach Tally', '#0f766e')
        + step('Arjun', 'the accountant', 'Sends them to Tally, fixes any that fail, reconciles, and checks dues and GST.', 'the books agree with the stock', '#9d174d')
        + step('Meera', 'the owner', 'Sees the whole day on the Dashboard and who did what in the Audit log.', '', '#4338ca')
        + '<h2>One example of the link</h2><div class="box">Sunita adds a new product and Rahul adds a new customer. Tally has not heard of either, so the two documents that use them <b>fail</b> to sync. '
        'Arjun sends the new product and customer to Tally (<i>Push new masters</i>) and the documents go through. You will do this in Chapter 5.</div></section>')
    toc_rows = ''.join(f'<tr><td>{n}</td><td><b>{esc(t)}</b><br><span class="who">{who}</span></td><td class="pg">{pages.get(cid, "")}</td></tr>' for cid, n, t, who in d.toc)
    back_names = [('Scorecard', 'sc'), ('When something looks different', 'tr'), ('Words explained', 'gl'), ('Appendix A: the numbers at a glance', 'ap'), ('Appendix B: who can do what', 'rm'), ('Appendix C: the commands', 'cm')]
    back_rows = ''.join(f'<tr><td></td><td><b>{esc(t)}</b></td><td class="pg">{pages.get(i, "")}</td></tr>' for t, i in back_names)
    toc = f'<section class="front"><h1>Contents</h1><table class="toc">{toc_rows}{back_rows}</table></section>'
    return cover + welcome + team + link + toc

def back(d):
    rows = ''.join(f'<tr><td>{n}</td><td>{esc(t)}<br><span class="small" style="color:#64748b">{who}</span></td><td>{d.steps_by_ch.get(n, 0)}</td><td><span class="tickbox"></span>Pass &nbsp; <span class="tickbox"></span>Fail</td><td style="width:34%"></td></tr>' for cid, n, t, who in d.toc)
    sc = ('<section class="chapter" id="sc"><h1>Scorecard</h1><p>Tick one box per chapter. For a failure, write the step number and what you saw instead.</p>'
          '<table><tr><th>Ch.</th><th>Chapter and person</th><th>Steps</th><th>Result</th><th>Notes (step number, what you saw)</th></tr>' + rows + '</table>'
          '<table><tr><td style="width:50%">Tester name: <br><br></td><td>Date: <br><br></td></tr><tr><td colspan="2">Overall: <span class="tickbox"></span> The whole system works &nbsp;&nbsp; <span class="tickbox"></span> Some things failed (see notes)</td></tr></table>'
          '<div class="box"><b>The three results that matter most.</b> If these pass, the main promise of the system holds: '
          '(1) Chapter 5, <i>Reconcile with Tally</i> says <b>0 stock and 0 party differences</b> after all the day\'s work; '
          '(2) Chapter 5, the <b>payment keyed in Tally</b> appears in the program after <i>Pull vouchers</i>, exactly once; '
          '(3) Chapter 9, the clean-up ends with <b>ALL CLEAN</b>.</div></section>')
    trouble = ('<section class="chapter" id="tr"><h1>When something looks different</h1><p>Do not worry. Find your situation, read what it means, and do what the right-hand column says. If it is not here, stop and write down the step number.</p>'
        '<table><tr><th style="width:30%">What you see</th><th style="width:30%">What it means</th><th>What to do</th></tr>'
        '<tr><td>The page <span class="kb">localhost:4000</span> will not open</td><td>The program is switched off</td><td>In PowerShell: <span class="kb">Get-Service stylo7ims.exe</span>. If it says <b>Stopped</b>, ask for help.</td></tr>'
        '<tr><td>Red <b>Invalid username or password, or the account is temporarily locked</b></td><td>Typed wrong, or five wrong tries locked it for 15 minutes</td><td>Check capital letters. If locked, wait 15 minutes or ask the administrator to use <i>Set password</i> (Chapter 6).</td></tr>'
        '<tr><td><b>Not reachable</b> in red on Tally Sync</td><td>Tally is closed or stuck</td><td>Look at Tally. Close any pop-up, make sure the company is open on <b>Gateway of Tally</b>, wait a minute, click <i>Refresh</i>. If Tally says "Not responding", wait five minutes; if it stays frozen, close and reopen it.</td></tr>'
        '<tr><td><b>Company not open</b> on Tally Sync</td><td>Tally is running but on the company list</td><td>Open the company in Tally (see Chapter 0, step 1).</td></tr>'
        '<tr><td>A document is <b>failed</b> with <i>Ledger ... does not exist</i> or <i>Stock Item ... does not exist</i></td><td>Tally has never heard of that customer or product</td><td>Tally Sync: <i>Push new masters</i>, then <i>Send queued vouchers now</i> (Chapter 5).</td></tr>'
        '<tr><td>A document is <b>failed</b> and mentions a <b>date</b></td><td>The date is not the 1st, 2nd or 31st (the free Tally allows only those)</td><td>Cancel the document (open it, red <i>Cancel voucher</i>) and make it again with the date 08/31/2025.</td></tr>'
        '<tr><td>The date box shows a different date than you typed</td><td>The first part was not selected</td><td>Click exactly on the <b>month</b> digits, then type the 8 digits again (Chapter 0, Rule 1).</td></tr>'
        '<tr><td>You cannot find your new document in the Sales list</td><td>The list shows demo sales from 2 September first</td><td>Type <span class="kb">S7-SAL</span> (or S7-PUR, S7-CN ...) in the Search box above the list.</td></tr>'
        '<tr><td>The <b>Save</b> button is grey</td><td>A box is empty, or you are selling more than the stock</td><td>Check the customer/supplier, the lines, and any red <i>only N in stock</i> tag.</td></tr>'
        '<tr><td>Your totals differ from the guide by a little</td><td>Somebody else tested before you, or a step was repeated</td><td>Run <span class="kb">npm run test-cleanup</span> and start the chapter again from the beginning of Chapter 1.</td></tr>'
        '<tr><td>Reconcile shows a difference you did not expect</td><td>Tally and the program disagree about an item or a balance</td><td>Write down the name and the two numbers. Do not try to fix it. Ask the person who runs the system.</td></tr>'
        '<tr><td>The program shows <b>Session expired</b> or throws you to the sign-in page</td><td>You were signed out (8-hour limit, or a password or role changed)</td><td>Sign in again.</td></tr>'
        '<tr><td>The clean-up says <b>FAILED</b> on a line</td><td>Tally refused to delete one item</td><td>It stops before resetting so nothing gets out of step. Delete that item in Tally by hand (open it, <b>Alt+D</b>), then run the command again.</td></tr></table></section>')
    gl_terms = [('Voucher / document', 'Any business paper: a sale, a purchase, a return, an order, a payment. Tally calls them vouchers.'),
        ('Customer / supplier', 'Someone who buys from us / someone we buy from. Both are "parties".'),
        ('Master', 'A record that exists before any paper is written: a product, a customer, a supplier. Documents refer to masters.'),
        ('Ledger', 'An account in Tally: a customer, a supplier, sales, tax, bank.'),
        ('Stock / stock ledger', 'How many of a product we hold / the history book of every move in or out.'),
        ('GST', 'The Indian goods and services tax. Charged on sales, paid on purchases.'),
        ('CGST + SGST', 'The two halves (central and state) of GST charged when the customer is in the same state as the shop.'),
        ('IGST', 'GST charged as one tax when the customer is in another state.'),
        ('GSTIN', 'A company\'s 15-character GST number. The last character is a check letter, so wrong numbers are caught.'),
        ('HSN', 'A government code that says what kind of product it is (6103 = knitted trousers).'),
        ('Place of supply', 'The state of the customer. It decides CGST+SGST or IGST.'),
        ('Credit note', 'A paper that reduces what a customer owes, because they returned goods.'),
        ('Debit note', 'The same, towards a supplier: we send goods back, so we owe less.'),
        ('Sales order / purchase order', 'A promise to sell / to buy later. It moves no stock and no money yet.'),
        ('Outstanding', 'Money still to be paid: receivable (customers owe us) and payable (we owe suppliers).'),
        ('Ageing', 'Outstanding money sorted by how late it is: not due, 1-30, 31-60, 61-90, over 90 days.'),
        ('Bill of materials (BOM)', 'The recipe: which materials, and how much of each, make one finished piece.'),
        ('Production order', 'An instruction to make a number of finished pieces. Completing it uses the materials and adds the pieces.'),
        ('Variance', 'The difference between what the recipe says and what was really used.'),
        ('Job work', 'Sending material to an outside tailor to be made up (the paper is called Material Out).'),
        ('Stock journal', 'A paper that moves material from one form into another, for example fabric into cut panels and scrap.'),
        ('WIP', 'Work in progress: half-made goods, such as cut panels.'),
        ('Outbox', 'The list of papers waiting to go to Tally, with their status: pending, sent, failed.'),
        ('Reconcile', 'To compare the program with Tally, item by item and party by party, and show any difference.'),
        ('Backup', 'A safety copy of all the data that can be restored if something goes wrong.')]
    gl = ('<section class="chapter" id="gl"><h1>Words explained</h1><table><tr><th style="width:28%">Word</th><th>What it means</th></tr>' + ''.join(f'<tr><td><b>{esc(a)}</b></td><td>{esc(b)}</td></tr>' for a, b in gl_terms) + '</table></section>')
    ap = ('<section class="chapter" id="ap"><h1>Appendix A: the numbers at a glance</h1><p>Every figure the guide expects, in order. Use it to check quickly. (Document numbers can differ by one or two.)</p>'
        '<table class="num2"><tr><th>Where</th><th>What</th><th>Expected</th></tr>'
        '<tr><td>Start</td><td>Low-stock items / Items tracked</td><td>4 / 327</td></tr>'
        '<tr><td>Start</td><td>Demo Lower Sport XL Grey stock</td><td>270 pcs</td></tr>'
        '<tr><td>Start</td><td>Demo Customer 004 outstanding</td><td>36,622.95</td></tr>'
        '<tr><td>Ch 2</td><td>New item code, its stock</td><td>DM-0328, 0.00 pcs (low)</td></tr>'
        '<tr><td>Ch 3</td><td>Sale 1 (Customer 004, 10 × 200)</td><td>2,000 + 100 tax (CGST 50, SGST 50) = 2,100</td></tr>'
        '<tr><td>Ch 3</td><td>After sale 1: stock / Customer 004 owes</td><td>260 / 38,722.95</td></tr>'
        '<tr><td>Ch 3</td><td>Sale 2 (Customer 007, 5 × 200)</td><td>1,000 + 50 tax (IGST 50) = 1,050; stock 255</td></tr>'
        '<tr><td>Ch 3</td><td>Sales order (3 × 218)</td><td>654 + 32.70 = 686.70; stock stays 255</td></tr>'
        '<tr><td>Ch 3</td><td>Credit note (4 × 200)</td><td>800 + 40 = 840; stock 259; owes 37,882.95</td></tr>'
        '<tr><td>Ch 3</td><td>Return of 7 refused</td><td>"exceeds invoiced balance (6)"</td></tr>'
        '<tr><td>Ch 3</td><td>Sale 3 (new customer, 2 × 218)</td><td>436 + 21.80 (IGST) = 457.80; stock 257</td></tr>'
        '<tr><td>Ch 4</td><td>Purchase (Fabric 01, 100 × 94)</td><td>9,400 + 470 = 9,870; stock 9,064</td></tr>'
        '<tr><td>Ch 4</td><td>Debit note (20 × 94)</td><td>1,880 + 94 = 1,974; stock 9,044; owe 7,896</td></tr>'
        '<tr><td>Ch 4</td><td>Purchase order (50 × 94)</td><td>4,700 + 235 = 4,935; stock stays 9,044</td></tr>'
        '<tr><td>Ch 4</td><td>BOM / cost per piece</td><td>5 materials / ₹148.70</td></tr>'
        '<tr><td>Ch 4</td><td>Production of 20</td><td>Material used 24 / 14 / 16 / 20 / 20; stock 495 → 515; variance 0</td></tr>'
        '<tr><td>Ch 4</td><td>Material out (Fabric 01, 3)</td><td>Stock 9,041</td></tr>'
        '<tr><td>Ch 4</td><td>Stock journal (cutting)</td><td>Fabric 06 − 3; Cut Panels 01 = 10 pcs; Offcuts = 1 kg</td></tr>'
        '<tr><td>Ch 4</td><td>Purchase of the new item (10 × 150)</td><td>1,500 + 75 = 1,575; stock 10</td></tr>'
        '<tr><td>Ch 5</td><td>Failed documents before the fix</td><td>2 (item and customer do not exist)</td></tr>'
        '<tr><td>Ch 5</td><td>Push new masters</td><td>"Pushed 1 ledgers and 1 items to Tally."</td></tr>'
        '<tr><td>Ch 5</td><td>Queue after fixing</td><td>12 sent · 0 failed · 0 dead</td></tr>'
        '<tr><td>Ch 5</td><td>Reconcile</td><td>328 items, 141 parties, 0 and 0 differences</td></tr>'
        '<tr><td>Ch 5</td><td>Preview of Tally</td><td>2101 vouchers; 12 test vouchers, 1 item, 1 ledger</td></tr>'
        '<tr><td>Ch 5</td><td>Receipt keyed in Tally</td><td>Reconcile: 1 party difference (-500); after pull 0; Customer 004 owes 37,382.95</td></tr>'
        '<tr><td>Ch 5</td><td>Supplier 001 payable</td><td>9,471</td></tr>'
        '<tr><td>Ch 5</td><td>GST for 31 Aug 2025</td><td>Outward 2,636 · output tax 132 (30/30/72) · input credit 451 · net -319</td></tr>'
        '<tr><td>Ch 5</td><td>HSN 6103</td><td>Quantity 13; taxable 2,636.00</td></tr>'
        '<tr><td>Ch 5</td><td>Low stock report</td><td>5 items</td></tr>'
        '<tr><td>Ch 8</td><td>Damaged pieces of Demo Lower Sport XL Grey</td><td>Adjustment −2: stock 257 → 255; reason Damaged</td></tr>'
        '<tr><td>Ch 8</td><td>Sale of 1 then cancelled</td><td>Two history lines (−1, then +1 reversal); stock stays 255; deleted in Tally; Reconcile 0 and 0</td></tr>'
        '<tr><td>Ch 9</td><td>After clean-up</td><td>Tally 2089 vouchers; 0 test data; dashboard back to 4 low-stock, 327 items</td></tr></table></section>')
    rm_rows = [('See every screen and report', '✓', '✓', '✓', '✓'), ('Admin menu: people, company, audit, data checks, Tally settings', '✓', '✗', '✗', '✗'),
        ('Make sales, sales orders, credit notes', '✓', '✓', '✗', '✗'), ('Make purchases, purchase orders, debit notes', '✓', '✗', '✓', '✗'),
        ('Add a product / change a product', '✓', '✗', '✓', '✗'), ('Add a customer or supplier', '✓', '✓', '✓', '✗'),
        ('Production, bill of materials, job work, stock journals', '✓', '✗', '✓', '✗'), ('Adjust stock (count difference, damage, loss)', '✓', '✗', '✓', '✗'), ('Cancel a sale (also after it reached Tally)', '✓', '✓', '✗', '✓'),
        ('Cancel a purchase (also after it reached Tally)', '✓', '✗', '✓', '✓'), ('Send to Tally, push masters, pull, reconcile', '✓', '✗', '✗', '✓'),
        ('Open GST, outstanding and reports; export to Excel', '✓', '✓', '✓', '✓')]
    rm = ('<section class="chapter" id="rm"><h1>Appendix B: who can do what</h1><p>Use this to check the "each person can do only their own job" part of the test. A ✗ means the button is missing or the program says no.</p>'
        '<table><tr><th>Action</th><th>Meera<br>admin</th><th>Rahul<br>sales</th><th>Sunita<br>store</th><th>Arjun<br>accounts</th></tr>' + ''.join(f'<tr><td>{a}</td><td style="text-align:center">{b}</td><td style="text-align:center">{c}</td><td style="text-align:center">{e}</td><td style="text-align:center">{f}</td></tr>' for a, b, c, e, f in rm_rows) + '</table></section>')
    cm = ('<section class="chapter" id="cm"><h1>Appendix C: the commands</h1><p>All are pasted into PowerShell after you go to the program folder:</p>' + CMD(r'cd D:\STYL07\app') +
        '<table><tr><th style="width:42%">Command</th><th>What it does</th></tr>'
        '<tr><td><span class="kb">npm run test-cleanup:preview</span></td><td>Lists test data in Tally. Changes nothing.</td></tr>'
        '<tr><td><span class="kb">npm run test-cleanup</span></td><td>Deletes all test data from Tally, resets the program to the clean demo data, then compares both. Ends with ALL CLEAN.</td></tr>'
        '<tr><td><span class="kb">npm run test-tally-receipt</span></td><td>Pretends the accountant typed a 500 rupee payment into Tally (Chapter 5).</td></tr>'
        '<tr><td><span class="kb">DEPLOY-NEW-VERSION.cmd</span> (double-click)</td><td>Installs a new version safely: backup, build, database upgrade, restart, health check.</td></tr>'
        '<tr><td><span class="kb">npm run dataset:verify</span></td><td>Proves the original demo data files are untouched (compares with a read-only pristine copy).</td></tr>'
        '<tr><td><span class="kb">npm run backup</span></td><td>Makes a safety copy of the data.</td></tr>'
        '<tr><td><span class="kb">npm run backup:verify</span></td><td>Proves the newest safety copy can be restored.</td></tr>'
        '<tr><td><span class="kb">Get-Service stylo7ims.exe</span></td><td>Shows whether the program is running as a background service.</td></tr>'
        '<tr><td><span class="kb">npm run test-users</span></td><td>Creates or resets the four test logins.</td></tr>'
        '<tr><td><span class="kb">npm run test-users:remove</span></td><td>Deletes the four test logins.</td></tr>'
        '<tr><td><span class="kb">npm run tally:check</span></td><td>Read-only check of the Tally connection (for technical people).</td></tr></table></section>')
    return sc + trouble + gl + ap + rm + cm

def make_html(d, pages):
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The Stylo7 Story Day: test guide</title><style>{CSS}</style></head><body>' + front(d, pages) + ''.join(d.parts) + back(d) + '</body></html>'

def to_pdf(html_path, pdf_path):
    if os.path.exists(pdf_path): os.remove(pdf_path)
    r = subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-pdf-header-footer', f'--print-to-pdf={pdf_path}', '--virtual-time-budget=15000', 'file:///' + html_path.replace('\\', '/')], capture_output=True, text=True, timeout=240)
    if not os.path.exists(pdf_path): raise RuntimeError('Chrome did not produce a PDF: ' + r.stderr[-500:])

def norm(t): return re.sub(r'\s+', ' ', t)

def find_pages(pdf_path, d):
    rd = PdfReader(pdf_path)
    texts = [norm(p.extract_text() or '') for p in rd.pages]
    pages = {}
    # first page after the table of contents
    toc_idx = next(i for i, t in enumerate(texts) if t.startswith('Contents') or ' Contents ' in t[:40])
    for cid, n, title, who in d.toc:
        for i in range(toc_idx + 1, len(texts)):
            if f'chapter {n} {title}'.lower() in texts[i].lower():
                pages[cid] = i + 1; break
    for name, cid in [('Scorecard', 'sc'), ('When something looks different', 'tr'), ('Words explained', 'gl'), ('Appendix A: the numbers at a glance', 'ap'), ('Appendix B: who can do what', 'rm'), ('Appendix C: the commands', 'cm')]:
        for i in range(toc_idx + 1, len(texts)):
            if texts[i].startswith(name): pages[cid] = i + 1; break
    return pages, len(rd.pages)

def cover_pdf():
    from reportlab.lib.colors import HexColor, white
    buf = io.BytesIO(); c = canvas.Canvas(buf, pagesize=A4); W, H = A4
    c.setFillColor(HexColor('#1e1b4b')); c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setFillColor(HexColor('#a5b4fc')); c.setFont('Helvetica', 12); c.drawString(24 * 2.835, H - 46 * 2.835, 'S T Y L O 7   I N V E N T O R Y   S Y S T E M')
    c.setFillColor(white); c.setFont('Helvetica-Bold', 44); c.drawString(24 * 2.835, H - 78 * 2.835, 'The Stylo7'); c.drawString(24 * 2.835, H - 98 * 2.835, 'Story Day')
    c.setFillColor(HexColor('#e0e7ff')); c.setFont('Helvetica', 15)
    for i, line in enumerate(['A story-mode guide to testing the whole system,', 'from the first sign-in to the last clean-up.', 'No technical knowledge needed.']):
        c.drawString(24 * 2.835, H - (116 + i * 8) * 2.835, line)
    cast = [('Meera', 'the owner', 'administrator'), ('Rahul', 'the salesman', 'sales role'), ('Sunita', 'the storekeeper', 'store role'), ('Arjun', 'the accountant', 'accounts role')]
    bw = (W - 48 * 2.835 - 3 * 7 * 2.835) / 4
    for i, (n, j, r) in enumerate(cast):
        x = 24 * 2.835 + i * (bw + 7 * 2.835); y = 62 * 2.835
        c.setFillColor(HexColor('#312e81')); c.roundRect(x, y, bw, 22 * 2.835, 6, stroke=0, fill=1)
        c.setFillColor(white); c.setFont('Helvetica-Bold', 13); c.drawString(x + 8, y + 13 * 2.835, n)
        c.setFillColor(HexColor('#c7d2fe')); c.setFont('Helvetica', 9.5); c.drawString(x + 8, y + 8 * 2.835, j); c.drawString(x + 8, y + 4 * 2.835, r)
    c.setFillColor(HexColor('#a5b4fc')); c.setFont('Helvetica', 10); c.drawString(24 * 2.835, 40 * 2.835, 'Four people  -  one working day  -  every screen  -  Sunday 31 August 2025')
    c.showPage(); c.save(); buf.seek(0)
    return PdfReader(buf).pages[0]

def finish(raw, out, d, pages):
    rd = PdfReader(raw); n = len(rd.pages)
    ov = io.BytesIO(); c = canvas.Canvas(ov, pagesize=A4)
    for i in range(n):
        if i > 0:
            c.setFont('Helvetica', 8); c.setFillColorRGB(.39, .45, .55)
            c.drawString(15 * 2.835, 9 * 2.835, 'Stylo7 IMS  |  The Story Day: test guide')
            c.drawRightString(A4[0] - 15 * 2.835, 9 * 2.835, f'Page {i + 1} of {n}')
        c.showPage()
    c.save(); ov.seek(0)
    ovr = PdfReader(ov)
    w = PdfWriter()
    for i, p in enumerate(rd.pages):
        if i == 0: w.add_page(cover_pdf()); continue
        p.merge_page(ovr.pages[i]); w.add_page(p)
    w.add_metadata({'/Title': 'The Stylo7 Story Day: a story-mode test guide', '/Author': 'Stylo7 IMS', '/Subject': 'End-to-end testing guide for every role'})
    w.add_outline_item('Cover', 0)
    for cid, num, title, who in d.toc:
        if cid in pages: w.add_outline_item(f'Chapter {num}: {title}', pages[cid] - 1)
    for name, cid in [('Scorecard', 'sc'), ('When something looks different', 'tr'), ('Words explained', 'gl'), ('Appendix A: numbers', 'ap'), ('Appendix B: roles', 'rm'), ('Appendix C: commands', 'cm')]:
        if cid in pages: w.add_outline_item(name, pages[cid] - 1)
    with open(out, 'wb') as f: w.write(f)

if __name__ == '__main__':
    d = build()
    open(TMP_HTML, 'w', encoding='utf-8').write(make_html(d, {}))
    to_pdf(TMP_HTML, RAW_PDF)
    pages, n = find_pages(RAW_PDF, d)
    print('pass 1 pages:', n, pages)
    d2 = build()
    open(TMP_HTML, 'w', encoding='utf-8').write(make_html(d2, pages))
    to_pdf(TMP_HTML, RAW_PDF)
    pages2, n2 = find_pages(RAW_PDF, d2)
    print('pass 2 pages:', n2, 'stable:', pages2 == pages)
    if pages2 != pages:
        d3 = build(); open(TMP_HTML, 'w', encoding='utf-8').write(make_html(d3, pages2)); to_pdf(TMP_HTML, RAW_PDF); pages2, n2 = find_pages(RAW_PDF, d3); d2 = d3
    finish(RAW_PDF, OUT, d2, pages2)
    print('written', OUT, os.path.getsize(OUT) // 1024, 'KB,', n2, 'pages')
