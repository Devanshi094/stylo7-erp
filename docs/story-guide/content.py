from lib import *

LOGINS = {
    'admin': ('test.admin', 'Stylo7-Admin-2026'),
    'sales': ('test.sales', 'Stylo7-Sales-2026'),
    'store': ('test.store', 'Stylo7-Store-2026'),
    'accounts': ('test.accounts', 'Stylo7-Accounts-2026'),
}
def LG(role):
    u, p = LOGINS[role]
    return K(u) + ' / ' + K(p)

def signin_steps(d, role, who, extra_see=''):
    u, p = LOGINS[role]
    d.step('If someone is still signed in, click ' + U('Sign out') + ' (bottom left of the menu). Then click the ' + U('Username') + ' box and paste: ' + K(u),
           tip='The sign-in page is always at ' + K('http://localhost:4000') + '. Click a box, then press <b>Ctrl+V</b> to paste.')
    d.step('Click the ' + U('Password') + ' box and paste: ' + K(p) + ' Then click ' + U('Sign in') + '.',
           see='The <b>Dashboard</b>. At the bottom left of the dark menu it says <b>' + u + '</b> and in brackets <b>(' + role + ')</b>. ' + extra_see + 'There is <b>no</b> "Change password" screen: these test logins are ready to use.',
           warn='Red message "Invalid username or password"? Check the spelling and capital letters (the password starts with a capital S). Five wrong tries lock the account for 15 minutes, so go slowly.')

def build():
    d = Doc()

    # ------------------------------------------------------------------ CHAPTER 0
    d.chapter('c0', 0, 'Before the day starts', 'You (the tester)', 'nobody yet', 10,
        'It is <b>Sunday, 31 August 2025</b>, the last day of the month, and the Stylo7 apparel company is closing its books. '
        'Four people will work through the day: the owner, a salesman, a storekeeper and an accountant. '
        'Before they arrive, you prepare the shop: you switch on the accounting program (Tally), open a command window, and make sure everything is clean.',
        'That everything needed is switched on, and that you know the three rules of the guide (the date, the words <i>IMS test</i>, and one person at a time).')
    d.step('<b>Install the new version (once).</b> Open the folder ' + K(r'D:\STYL07\app') + ' in File Explorer and <b>double-click</b> the file ' + U('DEPLOY-NEW-VERSION') + ' (it has a small gear icon and the type <i>Windows Command Script</i>). A black window opens and works through five steps by itself. In the middle, Windows asks <b>Do you want to allow this app to make changes?</b> Click <b>Yes</b>.',
           see='Five headings <b>1/5 … 5/5</b> and, at the very end in green, <b>DONE - the new version is running at http://localhost:4000</b>. The first step makes a safety copy of all the data, so nothing can be lost.',
           warn='The word <b>Backup failed</b> or <b>Build failed</b> in red means nothing was changed and the old version keeps running: stop and tell your developer. If you do not see the <b>Yes</b> question within a minute, look for a flashing icon in the taskbar.',
           tip='You can skip this step if the owner already did it. You will know the new version is running when the menu on the left shows <b>Stock history</b>.')
    d.step('<b>Open TallyPrime</b> (the accounting program). Its window must show the company ' + U('DEMO APPAREL WORKS - SYNTHETIC') + ' and the menu ' + U('Gateway of Tally') + '.',
           see='A blue-and-white menu with Masters, Transactions, Utilities and Reports, and the company name on the left.',
           warn='If you see a list of companies instead, choose the company and press Enter. If the list is empty: choose <b>Specify Path</b>, type ' + K(r'C:\TallyDemo\Native Tally Company') + ' and press Enter, then pick the company. Close any small pop-up boxes in Tally and then <b>do not click in Tally again until the guide asks you to</b>. Tally gets stuck if it is left in the middle of something.')
    d.step('<b>Open PowerShell</b> (a text window where you paste commands). Press the <b>Windows key</b>, type <b>PowerShell</b>, press <b>Enter</b>.',
           see='A window with a blinking cursor and a line that ends with <b>&gt;</b>.')
    d.step('<b>Go to the program folder.</b> Select the grey line below, copy it, click inside the PowerShell window, press <b>Ctrl+V</b> and then <b>Enter</b>.' + CMD(r'cd D:\STYL07\app'),
           see='The line before the cursor now ends with <b>D:\\STYL07\\app&gt;</b>.',
           tip='In this PDF you can drag your mouse over any grey or lilac text to select and copy it. There is also an easy click-to-copy version of the steps in the file <b>TEST-GUIDE-SIMPLE.html</b>.')
    d.step('<b>Check that nothing is left over from an earlier test.</b> Paste and press <b>Enter</b>:' + CMD('npm run test-cleanup:preview'),
           see='The line <b>Test data found: 0 voucher(s), 0 stock item(s), 0 ledger(s).</b> and under it <b>Preview only: nothing was changed.</b>',
           warn='A number bigger than 0 means someone tested before you. Paste this to wipe the old test data. Wait one to two minutes until the last line says <b>ALL CLEAN</b>, then carry on:' + CMD('npm run test-cleanup'))
    d.step('<b>Open the program in your web browser.</b> Open Chrome or Edge, click the address bar at the top, paste ' + K('http://localhost:4000') + ' and press <b>Enter</b>.',
           see='A white page with a box titled <b>Stylo7 IMS</b>, a Username box, a Password box and a purple <b>Sign in</b> button.',
           img=IMGTAG('s01_login.jpg', 'The sign-in page. This is where every chapter begins.'),
           warn='Page will not open? Paste this in PowerShell: ' + CMD('Get-Service stylo7ims.exe') + 'It should say <b>Running</b>. If it says <b>Stopped</b>, stop here and ask for help.')
    d.sub('The three rules of the day')
    d.step('<b>Rule 1: always use the date 08/31/2025.</b> The free version of Tally only accepts the 1st, 2nd and 31st of a month, so every document in this story is dated the 31st of August 2025. The date boxes are special, so here is exactly how to fill them in:<br>' + DATE_HOW,
           tip='Every time the guide says "<b>Date:</b>" this is what it means. It is the only fiddly thing in the whole guide.')
    d.step('<b>Rule 2: always type the words </b>' + K('IMS test') + '<b> in the Narration box</b> of every document you create. The clean-up command at the end finds your test papers by those words. A paper without them stays in Tally forever.')
    d.step('<b>Rule 3: one person tests at a time.</b> The program numbers documents one after another (S7-SAL-000001, S7-SAL-000002 ...). If two people test at once the numbers and the totals will not match this guide. If a number on your screen differs by one or two from the guide, but everything else matches, that is fine.',
           tip='Yellow <b>pending</b> tags turn green <b>sent</b> by themselves after about half a minute. That is the program sending your document to Tally. It is not a problem and you do not have to wait for it.')
    d.end_chapter(['Tally is open on the company', 'PowerShell is open in D:\\STYL07\\app', 'The preview said 0 vouchers, 0 items, 0 ledgers', 'The sign-in page opens at localhost:4000', 'I know how to type a date and I will type IMS test in every Narration'])

    # ------------------------------------------------------------------ CHAPTER 1
    d.chapter('c1', 1, 'Meera opens the shop', 'Meera, the owner (administrator)', LG('admin'), 20,
        'Meera owns Stylo7. She is the only person who can add or remove people, and she keeps an eye on everything. '
        'She arrives first, switches on the computer, signs in, and does her morning round: "Is the shop healthy? Who has a key? Are the books in order?"',
        'That the administrator can sign in without a password change, see the health of the business, see who has access, and see that the data is intact before the day begins.')
    d.step('On the sign-in page click the ' + U('Username') + ' box and paste: ' + K('test.admin'))
    d.step('Click the ' + U('Password') + ' box and paste: ' + K('Stylo7-Admin-2026') + ' Click ' + U('Sign in') + '.',
           see='The <b>Dashboard</b>. At the bottom left: <b>test.admin (admin)</b>. The menu on the left has <b>twelve</b> items and the last one is <b>Admin</b>. No password-change screen appears.')
    d.step('Read the eight boxes at the top of the Dashboard. Nothing to type.',
           see='<table><tr><th>Box</th><th>It should say</th></tr>'
               '<tr><td>Finished goods value</td><td>₹ 1,21,96,988</td></tr><tr><td>Raw material value</td><td>₹ 1,01,94,609</td></tr>'
               '<tr><td>Low-stock items</td><td><b>4</b> (orange)</td></tr><tr><td>Sales, last 30 days</td><td>₹ 5,92,342 · 95 invoices</td></tr>'
               '<tr><td>Receivables</td><td>₹ 16,07,512 · overdue ₹ 10,52,474 · 293 bills</td></tr><tr><td>Payables</td><td>₹ 1,01,58,088 · overdue ₹ 78,12,929 · 59 bills</td></tr>'
               '<tr><td>Items tracked</td><td><b>327</b></td></tr><tr><td>Tally outbox</td><td><b>0</b> and the words "nothing queued"</td></tr></table>',
           tip='Indian number style: ₹ 1,21,96,988 means one crore, twenty-one lakh and so on. These are the figures of the demo company at the start of the day. They will move as the day goes on.')
    d.step('Scroll down.', see='A bar chart <b>Sales vs purchases by month</b> with six months (2025-04 to 2025-09), a chart <b>Receivables ageing</b> with five bars (Not due, 1-30, 31-60, 61-90, 90+ days) and a chart <b>Sales by category</b> with Lower, Shorts and Capri.')
    d.sub('Who has a key to the shop? (the people list)')
    d.step('Click ' + U('Admin') + ' in the left menu. The page opens on the tab ' + U('Users') + '.',
           see='A list of <b>eight</b> people: <b>admin, store, sales, accounts</b> (the original demo logins, each with a yellow tag <b>must change password</b>) and <b>test.admin, test.sales, test.store, test.accounts</b> (green <b>active</b>, no yellow tag).',
           tip='The four original logins are locked on purpose: their old password is publicly known, so the program refuses to let them in until the owner chooses a new password. The four <b>test.</b> logins are the ones this guide uses.',
           img=IMGTAG('s12_admin.jpg', 'Admin, Users. Meera sees every person, their role, and who still must change a password. Below the list is the box for adding a new person (used in Chapter 6).'))
    d.step('Click the tab ' + U('Company') + '.',
           see='Three boxes: <b>Company name</b> (DEMO APPAREL WORKS - SYNTHETIC), <b>Home state code</b> = <b>27</b>, and <b>Company GSTIN</b> (empty). <b>Do not change anything.</b> The state code 27 (Maharashtra) is how the program decides whether tax is split in two (same state) or charged as one (other state).')
    d.step('Click the tab ' + U('Data checks') + '. Wait a few seconds.',
           see='A table of <b>32 rows</b>, <u>every one</u> with a green <b>pass</b> tag. It compares the program\'s data with the original company data: row counts, stock, bills, balances, tax totals.',
           tip='This tab is only meaningful <b>now</b>, before anybody creates a document. Later in the day several checks will show <b>FAIL</b> because the shop will have done new business. That is normal and not a fault.',
           warn='A red FAIL <u>now</u> means the data was changed before you started. Run the clean-up command from Chapter 0 and come back.')
    d.step('Click the tab ' + U('Audit log') + '.',
           see='A list of recent actions with the date, user and action, for example <b>login</b> for you. Every sign-in, every failed sign-in and every document will appear here later in the day.')
    d.sub('Is the accounting program connected?')
    d.step('Click ' + U('Tally Sync') + ' in the left menu. Wait about ten seconds for the boxes to fill in.',
           see='The box <b>Connection</b> says <b>Connected</b> in green with <b>http://localhost:9000 · 1 open</b>. <b>Company</b> shows DEMO APPAREL WORKS - SYNTHETIC and <b>GST mode: demo</b>.',
           warn='<b>Not reachable</b> in red means Tally is closed or stuck. Go to Tally, close any pop-up, make sure the company is open on <b>Gateway of Tally</b>, wait a minute and click ' + U('Refresh') + '.')
    d.step('Look under the boxes for the tabs ' + U('Outbox') + ', ' + U('Log') + ' and ' + U('Settings') + '. Click ' + U('Settings') + '.',
           see='A form with the Tally address, the company name, the <b>Tax mode</b> and the names of the accounts the program uses. <b>Only the administrator sees this tab.</b> Do not change anything; just look, then click ' + U('Outbox') + ' again.')
    d.end_chapter(['Signed in as test.admin without a password change', 'Dashboard showed 4 low-stock items and 327 items tracked', 'Users list showed 8 people', 'Company home state is 27', 'Data checks showed 32 passes', 'Tally Sync showed Connected'])

    # ------------------------------------------------------------------ CHAPTER 2
    d.chapter('c2', 2, 'Sunita checks the stores', 'Sunita, the storekeeper (store role)', LG('store'), 25,
        'Sunita runs the stores. Every morning she asks the same question: <i>"What do we have, and what are we running out of?"</i> '
        'Today there is also something new: a customer wants a joggers style Stylo7 has never made, so Sunita must add it to the system.',
        'Finding stock, reading the stock history of an item, the filters, the low-stock list, adding a new product, and the program refusing a mistake (a wrong tax code).')
    signin_steps(d, 'store', 'Sunita')
    d.step('Look at the left menu.', see='<b>Dashboard, Items &amp; Stock, Sales, Purchases, Parties, Outstanding, Production, GST, Tally Sync, Reports.</b> There is <b>no Admin</b> in the list: the storekeeper cannot add people or change settings.')
    d.sub('Finding stock')
    d.step('Click ' + U('Items & Stock') + '. Click the ' + U('Search') + ' box and paste: ' + K('Lower Sport XL Grey'),
           see='One row: <b>DM-0060 · Demo Lower Sport XL Grey · Lower · 270.00 pcs · 136.00 · 36,720 · HSN 6103 · GST 5</b>. At the bottom left: <b>1 records</b>.',
           img=IMGTAG('s03_items.jpg', 'Items and Stock. Searching for a product by part of its name.'))
    d.step('Click anywhere on that row.',
           see='A window opens. Along the top: <b>In stock 270.00 pcs</b>, <b>Std cost ₹ 136.00</b>, <b>Selling rate ₹ 218.00</b>, <b>HSN / GST 6103 / 5%</b>, <b>Reorder level 25</b>. Underneath a table called <b>Stock ledger</b>: every time the item moved in or out, newest first. The <b>Balance</b> in the top line is <b>270</b>.',
           tip='The stock history is the "history book" of one product: sale, purchase, return, production. When someone says "the stock number looks wrong", this is where you look first.')
    d.step('Click the <b>×</b> at the top right of the window to close it. Then click in the Search box, press <b>Ctrl+A</b> and <b>Delete</b> to empty it.')
    d.step('Use the drop-down boxes: ' + U('Category') + ' = <b>Capri</b>, ' + U('Style') + ' = <b>Relaxed</b>, ' + U('Size') + ' = <b>M</b>, ' + U('Colour') + ' = <b>Maroon</b>.',
           see='Exactly <b>1 records</b>: the Capri Relaxed M Maroon.')
    d.step('Set all four drop-downs back to <b>All</b>. Tick the little box ' + U('Low stock only') + '.',
           see='<b>4 records</b>, each with an orange <b>low</b> tag next to its stock number. Un-tick the box.',
           tip='"Low" means the stock is at or below the item\'s <b>reorder level</b>: time to buy or make more.')
    d.sub('A new product arrives')
    d.step('Click ' + U('New item') + ' (top right). A form opens. Fill in the boxes one by one. In ' + U('Name') + ' paste ' + K('Demo IMS Test Jogger'),
           tip='The name must be <b>exactly</b> the same in Tally. If one letter differs, the accounting program will not know the product.')
    d.step('Choose ' + U('Unit') + ' = <b>pcs</b> (already chosen), ' + U('Category') + ' = <b>Lower</b>, ' + U('Stock group') + ' = <b>Lower - Sport</b>.')
    d.step('In ' + U('HSN (4–8 digits)') + ' type the <u>wrong</u> code ' + K('61') + '. In ' + U('GST rate %') + ' leave <b>5</b>. In ' + U('Standard cost') + ' type ' + K('150') + ', ' + U('Selling rate') + ' type ' + K('300') + ', ' + U('Opening qty') + ' leave <b>0</b>, ' + U('Reorder level') + ' type ' + K('10') + '. Click ' + U('Create item') + '.',
           see='A <b>red</b> message: <b>Validation failed: hsn: Invalid</b>. The form stays open and nothing is saved. (An HSN is a government product code with 4 to 8 digits; 61 is too short.)')
    d.step('Change the ' + U('HSN') + ' box to the right code ' + K('6103') + ' and click ' + U('Create item') + ' again.',
           see='The window closes. The program has made a new product code (<b>DM-0328</b>).')
    d.step('Click the ' + U('Search') + ' box and paste ' + K('IMS Test'),
           see='One row: <b>DM-0328 · Demo IMS Test Jogger · Lower · 0.00 pcs · 150.00 · 0 · 6103 · 5</b>, with an orange <b>low</b> tag (it has 0 and the reorder level is 10).')
    d.step('Quick check of what Sunita may do. Click ' + U('Sales') + ' in the menu.',
           see='The page opens, but there is <b>no</b> purple <b>New Sales</b> button: the store role cannot make sales. Now click ' + U('Purchases') + '; there <u>is</u> a <b>New Purchase</b> button (she will use it in Chapter 4).')
    d.end_chapter(['Search found Demo Lower Sport XL Grey with 270.00 pcs', 'The item window showed HSN 6103 and a stock ledger', 'The filter combination found exactly 1 record', 'Low stock only showed 4 records', 'HSN 61 was refused with a red message', 'The new item DM-0328 was created with 0 stock', 'No Admin menu and no New Sales button for the store role'])

    # ------------------------------------------------------------------ CHAPTER 3
    d.chapter('c3', 3, 'Rahul at the sales desk', 'Rahul, the salesman (sales role)', LG('sales'), 45,
        'Rahul talks to customers all day. Today he sells to two old customers, takes an order for next week, accepts a return, tries to sell more than the shop owns (the program should stop him) '
        'and signs up a brand new customer in Gujarat. Every sale has tax, and the tax depends on <i>where</i> the customer is.',
        'Making sales with correct tax (two taxes in the same state, one tax in another state), stock and money updating, refusing overselling, orders, returns (credit notes) and a new customer with a tax number.')
    signin_steps(d, 'sales', 'Rahul')
    d.step('Look at the Dashboard and the left menu.',
           see='The same eight boxes as in Chapter 1, but the menu has <b>no Admin</b> and the name at the bottom left is <b>test.sales (sales)</b>.',
           img=IMGTAG('s02_dash_sales.jpg', 'The Dashboard as Rahul sees it. The menu on the left stops at Reports: there is no Admin.'))
    d.sub('A new customer from Gujarat')
    d.step('Click ' + U('Parties') + ' and then ' + U('New customer') + ' (top right). In ' + U('Name') + ' paste ' + K('Demo IMS Test Traders'))
    d.step('Click the ' + U('GSTIN') + ' box and paste this <u>wrong</u> tax number: ' + K('24AAPFU0939F1ZA') + ' Then click ' + U('Validate') + '.',
           see='A <b>red</b> message: <b>Invalid: Checksum mismatch</b>. (A GSTIN has a hidden check letter at the end. The program calculates it and notices the number is wrong.)')
    d.step('Click in the GSTIN box, press <b>Ctrl+A</b>, and paste the <u>right</u> number: ' + K('24AAPFU0939F1Z1') + ' Click ' + U('Validate') + '.',
           see='A <b>green</b> message: <b>Valid GSTIN · state 24</b>, and the ' + U('State (place of supply)') + ' box changes to <b>24 · Gujarat</b> by itself.',
           tip='This is a made-up number that passes the check. It is not a real company.')
    d.step('In ' + U('Credit days') + ' type ' + K('20') + ' and click ' + U('Save') + '. Then in the Search box paste ' + K('IMS Test'),
           see='One row: <b>Demo IMS Test Traders</b>, state <b>24 · Gujarat</b>, the GSTIN, credit days <b>20</b>, outstanding <b>0.00</b>.')
    d.sub('Sale 1: the same state (tax in two parts)')
    d.step('Click ' + U('Sales') + ' in the menu, then click ' + U('New Sales') + ' (purple, top right). A form opens.',
           img=IMGTAG('s04_form.jpg', 'The New Sales form, ready to save. Date, customer, narration and the item line with quantity and rate are filled in.'))
    d.step('<b>Date:</b> ' + DATE_HOW)
    d.step('<b>Customer:</b> click the drop-down and choose <b>Demo Customer 004 · 27</b> (the 27 is the customer\'s state: the same as the shop\'s). <b>Narration:</b> paste ' + K('IMS test'))
    d.step('Click the box ' + U('Add item: type name or code…') + ' and paste ' + K('Demo Lower Sport XL Grey') + ' Click the item that appears underneath (it also shows <i>stock 270.0 pcs</i>).')
    d.step('In the table change ' + U('Qty') + ' from 1 to ' + K('10') + ' and ' + U('Rate') + ' from 218 to ' + K('200') + '.',
           see='Under the table on the right: <b>Taxable ₹ 2,000.00</b>. (10 pieces × ₹200.)')
    d.step('Click ' + U('Save Sales') + '.',
           see='A green message at the top: <b>Created S7-SAL-000001: taxable ₹2,000.00, GST ₹100.00, total ₹2,100.00. Queued for Tally.</b>',
           img=IMGTAG('s05_banner.jpg', 'After saving. The green message gives the document number and the amounts. The list below shows the old demo sales, so Rahul has to search for his new one.'),
           tip='The document number may be different if this system was tested before. Use whatever number your screen shows.')
    d.step('Your new sale is not in the list below because the list shows demo sales from September first. Click the ' + U('Search') + ' box above the list and paste ' + K('S7-SAL'),
           see='One row: <b>S7-SAL-000001 · 2025-08-31 · Demo Customer 004 · 2,000.00 · 100.00 · 2,100.00</b>, with <b>posted</b> in green and <b>pending</b> in yellow (or <b>sent</b> in green if half a minute has passed).',
           img=IMGTAG('s05b_search.jpg', 'Searching S7-SAL finds only the sales made in this program.'))
    d.step('Click that row.',
           see='A window with the sale. The line shows <b>10.000 pcs · 200.00 · 2,000.00 · GST 5 · CGST 50.00 · SGST 50.00 · IGST 0.00</b>. Under it <b>Ledger postings</b>: Demo Customer 004 <b>2,100.00</b> (they owe us), Demo Domestic Sales <b>2,000.00</b>, Demo Output Tax <b>100.00</b>. Place of supply <b>27</b>.',
           img=IMGTAG('s06_detail.jpg', 'The sale in detail. Same state, so the 5% tax is split into CGST 50 and SGST 50. There is a button to see the message sent to Tally and a red Cancel button (it disappears once Tally has the document).'),
           tip='Same state means two taxes (central and state), half each. A different state means one tax (IGST). You will see that in the next sale.')
    d.step('Close the window (the <b>×</b>). Prove the stock went down: click ' + U('Items & Stock') + ' and search ' + K('Lower Sport XL Grey'),
           see='Stock is now <b>260.00 pcs</b> (it was 270).')
    d.step('Prove the money moved: click ' + U('Parties') + ', search ' + K('Demo Customer 004'),
           see='<b>Outstanding</b> is now <b>38,722.95</b> (it was 36,622.95; the sale added 2,100).')
    d.sub('Sale 2: another state (one tax)')
    d.step('Sales → ' + U('New Sales') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Customer:</b> <b>Demo Customer 007 · 24</b>. <b>Narration:</b> ' + K('IMS test'))
    d.step('Add the item ' + K('Demo Lower Sport XL Grey') + ' with ' + U('Qty') + ' ' + K('5') + ' and ' + U('Rate') + ' ' + K('200') + '. Click ' + U('Save Sales') + '.',
           see='Green message: <b>taxable ₹1,000.00, GST ₹50.00, total ₹1,050.00</b>.')
    d.step('Search ' + K('S7-SAL') + ' and click the row with <b>1,050.00</b>.',
           see='<b>CGST 0.00 · SGST 0.00 · IGST 50.00</b> and place of supply <b>24</b>. One tax instead of two, because Gujarat is another state. Stock of the item is now <b>255</b>.')
    d.sub('Trying to sell what we do not have')
    d.step('Sales → ' + U('New Sales') + ', customer <b>Demo Customer 004 · 27</b>. Add ' + K('Demo Lower Sport XL Grey') + ' and change ' + U('Qty') + ' to ' + K('500') + '.',
           see='A <b>red</b> tag next to the item: <b>only 255 in stock</b>. The purple <b>Save Sales</b> button is <b>grey</b>: you cannot click it. Click ' + U('Cancel') + '; nothing is saved.')
    d.sub('An order for next week (no stock moves yet)')
    d.step('On the Sales page click the tab ' + U('Sales Order') + ' and then ' + U('New Sales Order') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Customer:</b> <b>Demo Customer 004 · 27</b>. <b>Narration:</b> ' + K('IMS test'))
    d.step('A new box ' + U('Due date') + ' is there. Fill it the same way with the digits ' + K('09152025') + ' (15 September 2025). Add ' + K('Demo Lower Sport XL Grey') + ', ' + U('Qty') + ' ' + K('3') + ', leave the rate at <b>218</b>. Click ' + U('Save Sales Order') + '.',
           see='Green message: <b>taxable ₹654.00, GST ₹32.70, total ₹686.70</b>. An order is only a promise: open it and you see the item, but <b>no Ledger postings</b>, and the item\'s stock is still <b>255</b>.')
    d.sub('A customer returns goods (credit note)')
    d.step('Click the tab ' + U('Credit Note') + ' and then ' + U('New Credit Note') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Customer:</b> <b>Demo Customer 004 · 27</b>.')
    d.step('In ' + U('Against invoice (optional)') + ' choose the line ending in <b>₹2,100.00</b> (it starts with S7-SAL-). Add ' + K('Demo Lower Sport XL Grey') + ' with ' + U('Qty') + ' ' + K('4') + ' and ' + U('Rate') + ' ' + K('200') + '. Narration ' + K('IMS test') + '. Click ' + U('Save Credit Note') + '.',
           see='Green message: <b>taxable ₹800.00, GST ₹40.00, total ₹840.00</b>.')
    d.step('Check the effects: ' + U('Items & Stock') + ' → the item shows <b>259.00 pcs</b> (4 came back). ' + U('Parties') + ' → Demo Customer 004 <b>Outstanding</b> is <b>37,882.95</b> (38,722.95 minus 840).')
    d.step('Try to give back too much. Credit Note tab → ' + U('New Credit Note') + ', same customer, same invoice, same item with ' + U('Qty') + ' ' + K('7') + ' → ' + U('Save Credit Note') + '.',
           see='A red message: <b>Return qty for Demo Lower Sport XL Grey exceeds invoiced balance (6)</b>. Only 6 pieces were left to return (10 sold, 4 already returned). Click ' + U('Cancel') + '.')
    d.sub('Selling to the new customer (this one will need help)')
    d.step('Sales → ' + U('New Sales') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Customer:</b> <b>Demo IMS Test Traders · 24</b>. <b>Narration:</b> ' + K('IMS test'))
    d.step('Add ' + K('Demo Lower Sport XL Grey') + ', change ' + U('Qty') + ' to ' + K('2') + ' and leave the rate at <b>218</b>. Click ' + U('Save Sales') + '.',
           see='Green message: <b>taxable ₹436.00, GST ₹21.80, total ₹457.80</b>. Open it: <b>IGST 21.80</b> (Gujarat). The item\'s stock is now <b>257</b>.',
           tip='Rahul\'s part is done, but this document has a problem that only the accountant can fix, because the accounting program has never heard of this new customer. You will see it in Chapter 5.')
    d.end_chapter(['Wrong GSTIN refused, right one accepted (state 24)', 'Sale 1: 2,000 + 100 tax, CGST 50 + SGST 50, stock 260, outstanding 38,722.95', 'Sale 2: IGST 50 for Gujarat, stock 255', 'Selling 500 was blocked', 'Sales order: 686.70, stock unchanged', 'Credit note: 840, stock 259, outstanding 37,882.95; returning 7 was refused', 'Sale to the new customer: 457.80 with IGST 21.80, stock 257'])

    # ------------------------------------------------------------------ CHAPTER 4
    d.chapter('c4', 4, 'Sunita buys and makes things', 'Sunita, the storekeeper (store role)', LG('store'), 45,
        'Later that day Sunita buys fabric from a supplier, returns a little of it, orders more for next week, and starts the factory: 20 pairs of joggers made from the recipe (the bill of materials). '
        'She also sends some fabric out to an outside tailor, records cutting waste, and buys ten of the brand-new joggers from the supplier.',
        'Purchases with tax, supplier returns (debit notes), purchase orders, the production recipe and how it uses stock, the program refusing impossible production, outside job work, cut panels and scrap, and a purchase of the new item.')
    signin_steps(d, 'store', 'Sunita')
    d.sub('Buying fabric')
    d.step('Click ' + U('Purchases') + ' and then ' + U('New Purchase') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Supplier:</b> <b>Demo Supplier 001 · 27</b>. <b>Narration:</b> ' + K('IMS test'))
    d.step('Add ' + K('Demo Fabric 01') + ', ' + U('Qty') + ' ' + K('100') + ', ' + U('Rate') + ' ' + K('94') + '. Click ' + U('Save Purchase') + '.',
           see='Green message: <b>taxable ₹9,400.00, GST ₹470.00, total ₹9,870.00</b>. Open the row (search ' + K('S7-PUR') + '): <b>CGST 235 · SGST 235</b>. Postings: the supplier is <b>credited</b> 9,870 (we owe them).')
    d.step('Check stock: ' + U('Items & Stock') + ', search ' + K('Demo Fabric 01'),
           see='<b>9,064.00 mtr</b> (it was 8,964).')
    d.sub('Sending some back (debit note) and ordering more')
    d.step('Purchases → tab ' + U('Debit Note') + ' → ' + U('New Debit Note') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Supplier:</b> Demo Supplier 001. <b>Against invoice:</b> the line ending <b>₹9,870.00</b>. Add ' + K('Demo Fabric 01') + ', ' + U('Qty') + ' ' + K('20') + ', ' + U('Rate') + ' ' + K('94') + '. Narration ' + K('IMS test') + '. Click ' + U('Save Debit Note') + '.',
           see='Green message: <b>taxable ₹1,880.00, GST ₹94.00, total ₹1,974.00</b>. Fabric stock is now <b>9,044.00 mtr</b>.')
    d.step('Check what the shop owes: ' + U('Outstanding') + ' → tab ' + U('Payable') + '. Look for <b>Demo Supplier 001</b> in the ageing table.',
           see='Total <b>7,896</b> (9,870 − 1,974).')
    d.step('Purchases → tab ' + U('Purchase Order') + ' → ' + U('New Purchase Order') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Supplier:</b> Demo Supplier 001. ' + U('Due date') + ': ' + K('09152025') + '. Add ' + K('Demo Fabric 01') + ' ' + U('Qty') + ' ' + K('50') + ' ' + U('Rate') + ' ' + K('94') + '. Narration ' + K('IMS test') + '. Save.',
           see='Green message: <b>taxable ₹4,700.00, GST ₹235.00, total ₹4,935.00</b>. The fabric stock stays <b>9,044</b>: an order is only a promise.')
    d.sub('Making clothes: the recipe')
    d.step('Click ' + U('Production & Job work') + ' and then the tab ' + U('BOM') + '. In the box under ' + U('Finished item') + ' paste ' + K('Lower Everyday S Navy') + ' and click the item that appears.',
           see='A table with <b>5 materials</b>: <b>Demo Fabric 06 (1.2 mtr), Demo Elastic (0.7), Demo Drawcord (0.8), Demo Woven Label (1), Demo Polybag (1)</b> per piece, with their cost and how much of each is in stock. Below: <b>Cost per piece at standard cost: ₹ 148.70</b>.',
           tip='BOM means "bill of materials": the recipe for one finished piece. Do not change anything here.')
    d.step('Click the tab ' + U('Orders') + '. In ' + U('Finished item') + ' paste ' + K('Lower Everyday S Navy') + ', click the item, make sure ' + U('Quantity') + ' says ' + K('20') + ', and click ' + U('Create order') + '.',
           see='Green message <b>Production order created</b>. Under the form: <b>Material required for 20: Demo Fabric 06 24.00 mtr · Demo Elastic 14.00 mtr · Demo Drawcord 16.00 mtr · Demo Woven Label 20.00 pcs · Demo Polybag 20.00 pcs</b> and no "short" warnings.')
    d.step('Scroll to <b>Production orders</b>. In ' + U('Completion date') + ' type the date: ' + DATE_HOW + ' Then on the row of your order (<b>S7-PRD-000001</b>, quantity 20) click ' + U('Complete') + '.',
           see='Green message: <b>S7-PRD-000001 completed (BOM consumed, stock journal queued for Tally)</b>. The row now says <b>completed</b> and the date 2025-08-31.',
           img=IMGTAG('s11_prod.jpg', 'Production orders. Here one order has been completed (20 pieces) and a second, impossible one has been cancelled (see below).'))
    d.step('Click ' + U('Variance') + ' on the completed row.',
           see='A table where every line says <b>0.000</b> in the Variance column and the line below says <b>Net variance value: ₹ 0.00</b>. (Planned and actual material are identical: 24, 14, 16, 20 and 20.)',
           img=IMGTAG('s11b_variance.jpg', 'Variance: what was planned against what was really used. Zero means the recipe was followed exactly.'))
    d.step('Close the window. Check the stock of the finished item: ' + U('Items & Stock') + ', search ' + K('Lower Everyday S Navy'),
           see='<b>515.00 pcs</b> (it was 495: twenty new pieces). In the <b>Stock history</b> of <b>Demo Fabric 06</b> there is a new line of <b>−24</b>.')
    d.step('Now the impossible order. Production → Orders. Paste ' + K('Lower Everyday S Navy') + ' in ' + U('Finished item') + ', set ' + U('Quantity') + ' to ' + K('1000000') + ' and click ' + U('Create order') + '.',
           see='The line <b>Material required for 1000000:</b> now shows <b>⚠ short</b> after the materials: the shop does not own a million pieces of fabric.')
    d.step('On the new row (<b>S7-PRD-000002</b>) click ' + U('Complete') + '.',
           see='A <b>red</b> message: <b>Insufficient stock for Demo Fabric 06: need 1200000, have 7374.4</b>. Nothing changes.',
           tip='The completion date can stay as it is; the program refuses before it looks at the date.')
    d.step('Click ' + U('Cancel') + ' on that row.', see='The row shows <b>cancelled</b> in red.')
    d.sub('Sending cloth to an outside tailor, and cutting waste')
    d.step('Click the tab ' + U('Job work') + '. ' + U('Job-work supplier') + ': <b>Demo Supplier 001</b>. ' + U('Date') + ': ' + DATE_HOW + ' In the item box paste ' + K('Demo Fabric 01') + ', click the item, set ' + U('Issue qty') + ' to ' + K('3') + '. Click ' + U('Create Material Out') + '.',
           see='Green message: <b>Material Out S7-MO-000001 created</b>. The list <i>Job-work issues</i> below shows it. Fabric stock is now <b>9,041.00 mtr</b>.')
    d.step('Try too much: add ' + K('Demo Fabric 01') + ' with ' + U('Issue qty') + ' ' + K('1000000') + ' and click ' + U('Create Material Out') + '.',
           see='Red message: <b>Insufficient stock for Demo Fabric 01: need 1000000, have 9041</b>. Remove that line with the red <i>remove</i> link or reload the page.')
    d.step('Click the tab ' + U('WIP & scrap') + '. Look at the table <i>WIP and scrap on hand</i>.',
           see='Nine lines: eight <b>Demo Cut Panels</b> (work in progress) and <b>Demo Fabric Offcuts</b> (scrap), all with <b>0</b>.')
    d.step('In the box <b>Stock journal</b>, left side (<i>Consume (out)</i>) paste ' + K('Demo Fabric 06') + ', click the item, set the quantity to ' + K('3') + '. Right side (<i>Produce (in)</i>) add ' + K('Demo Cut Panels 01') + ' with quantity ' + K('10') + ', and also ' + K('Demo Fabric Offcuts') + ' with quantity ' + K('1') + '. ' + U('Date') + ': ' + DATE_HOW + ' Click ' + U('Post stock journal') + '.',
           see='Green message: <b>Stock Journal S7-SJ-000002 created</b>. The table at the top now shows <b>Demo Cut Panels 01 · 10.00 pcs</b> and <b>Demo Fabric Offcuts · 1.00 kg</b>. (3 metres of fabric were cut into 10 panels, leaving 1 kg of scrap.)')
    d.sub('Buying the new product')
    d.step('Purchases → ' + U('New Purchase') + '. <b>Date:</b> ' + DATE_HOW + ' <b>Supplier:</b> Demo Supplier 001. Narration ' + K('IMS test') + '. Add ' + K('Demo IMS Test Jogger') + ', ' + U('Qty') + ' ' + K('10') + ', ' + U('Rate') + ' ' + K('150') + '. Click ' + U('Save Purchase') + '.',
           see='Green message: <b>taxable ₹1,500.00, GST ₹75.00, total ₹1,575.00</b>. The stock of Demo IMS Test Jogger is now <b>10.00 pcs</b>.',
           tip='Like the sale to the new customer, this document will fail in Tally: the accounting program has never heard of this product. The accountant fixes both in Chapter 5.')
    d.end_chapter(['Purchase: 9,400 + 470 tax, fabric stock 9,064', 'Debit note: 1,974, supplier owes 7,896, stock 9,044', 'Purchase order: 4,935, stock unchanged', 'BOM showed 5 materials and ₹148.70 per piece', 'Production order completed, variance 0, finished stock 515', 'The million-piece order showed short and was refused', 'Material out: stock 9,041; too much was refused', 'Stock journal made 10 cut panels and 1 kg scrap', 'Purchase of the new item: 1,575, stock 10'])

    # ------------------------------------------------------------------ CHAPTER 5
    d.chapter('c5', 5, 'Arjun, the accountant', 'Arjun, the accountant (accounts role)', LG('accounts'), 60,
        'Arjun keeps the books in Tally, and Tally must agree with the stock program. At month end he asks three questions: '
        '"Did every document reach Tally? Who still owes us money and whom do we owe? How much tax do we pay?" '
        'Two documents did not reach Tally. Arjun finds out why and fixes it, then proves both programs agree, records a customer payment and checks the tax.',
        'Sending documents to Tally, reading failures, adding missing masters, the reconciliation (the most important test), bringing a payment keyed in Tally into the program, outstanding money, tax reports and exports.')
    signin_steps(d, 'accounts', 'Arjun')
    d.sub('Did everything reach Tally?')
    d.step('Click ' + U('Tally Sync') + '. Wait ten seconds for the boxes to fill.',
           see='<b>Connection: Connected</b>. The <b>Queue</b> box shows a number of <b>pending</b> documents (the program sends by itself every half minute, so the number depends on how long you took) and the list <b>Outbox</b> shows your documents with <b>pending</b>, <b>sent</b> or <b>failed</b>.',
           img=IMGTAG('s07_pending.jpg', 'The Tally Sync centre early in the story: Connected, documents queued (pending) and one already sent.'))
    d.step('Click ' + U('Send queued vouchers now') + '. Wait about ten seconds.',
           see='A green message that ends with <b>… 2 not sent</b> (for example <b>Processed 12: 10 sent, 2 not sent</b>, or <b>Processed 2: 0 sent, 2 not sent</b> if the program had already sent the rest). In the Outbox, <u>two rows are red</u>: <b>failed</b>.')
    d.step('Read the red words in the last column of the two failed rows.',
           see='<b>S7-PUR-000002</b> (the purchase of the new jogger): <b>Stock Item \'Demo IMS Test Jogger\' does not exist!</b> and <b>S7-SAL-000003</b> (the sale to <b>Demo IMS Test Traders</b>): <b>Ledger \'Demo IMS Test Traders\' does not exist!</b> The Queue box says <b>2 failed</b>.',
           img=IMGTAG('s14_failed.jpg', 'Two documents failed, with Tally\'s own words. Tally does not know the new product and the new customer yet. (The picture was taken in a shorter test run, so its document numbers are S7-SAL-000001 and S7-PUR-000001; in your story they are S7-SAL-000003 and S7-PUR-000002.)'),
           tip='This is Tally speaking: it will not accept a document that mentions a customer or a product it has never heard of. The cure is to introduce them first.')
    d.step('Click ' + U('Push new masters') + '.',
           see='A green message: <b>Pushed 1 ledgers and 1 items to Tally.</b> (A "ledger" is an account, here the new customer. An "item" is the new product.)',
           tip='The program also retries failed documents by itself every minute or so. If the two rows have already turned green when you look, that is fine; the next click may then say <b>Processed 0</b>.',
           img=IMGTAG('s15_push.jpg', 'Introducing the new customer and product to Tally. The failed rows are still red until they are tried again.'))
    d.step('Click ' + U('Send queued vouchers now') + ' again.',
           see='<b>Processed 2: 2 sent, 0 not sent.</b> Both rows are green <b>sent</b> and the <b>Tries</b> column says <b>2</b>. The Queue box reads <b>0 pending</b> and all your documents (<b>12 sent · 0 failed · 0 dead</b>).',
           img=IMGTAG('s16_sent.jpg', 'Fixed. Nothing was lost and nothing was sent twice.'))
    d.sub('The most important test: do both programs agree?')
    d.step('Click ' + U('Reconcile with Tally') + '. Wait up to twenty seconds.',
           see='A green message: <b>Reconciled 328 items and 141 parties: 0 stock and 0 party differences.</b> A card <b>Reconciliation result</b> appears with <b>All stock matches</b> and <b>All balances match</b>, and the box <b>Last reconcile</b> says <b>Matched</b>.',
           img=IMGTAG('s08_reconcile.jpg', 'The reconciliation. Every item\'s stock and every customer\'s and supplier\'s balance is the same in the program and in Tally.'),
           tip='<b>This is the heart of the system.</b> If this says "0 and 0" after all the day\'s work, then everything Rahul and Sunita did is exactly what Tally holds.',
           warn='A difference is shown as a line with the item or party name, the program\'s figure, Tally\'s figure and the difference. Write it down and tell the person who runs the system. Do not try to fix it by changing anything.')
    d.step('Now look at Tally\'s side yourself, with a command. Go to the PowerShell window. Paste and press <b>Enter</b>:' + CMD('npm run test-cleanup:preview'),
           see='<b>Tally holds 2101 vouchers. Test data found: 12 voucher(s), 1 stock item(s), 1 ledger(s).</b> Below it a list: 3 Sales, 1 Credit Note, 1 Sales Order, 2 Purchases, 1 Debit Note, 1 Purchase Order, 2 Stock Journals, 1 Material Out, then <b>item Demo IMS Test Jogger</b> and <b>ledger Demo IMS Test Traders</b>. It ends with <b>Preview only: nothing was changed.</b>',
           tip='2101 is the 2,089 original vouchers plus your 12. The command only <i>looks</i> at Tally.')
    d.sub('A customer pays (the payment is keyed in Tally)')
    d.step('In real life Arjun would type a receipt into Tally himself. To keep this guide safe, one command does it for you. Paste in PowerShell and press <b>Enter</b>:' + CMD('npm run test-tally-receipt'),
           see='<b>DONE: a receipt of Rs 500 from Demo Customer 004 was keyed in Tally against invoice S7-SAL-000001 (dated 31-Aug-2025).</b> and <b>The app does not know about it yet.</b>')
    d.step('Back in the browser, ' + U('Tally Sync') + ' → ' + U('Reconcile with Tally') + '.',
           see='<b>Reconciled 328 items and 141 parties: 0 stock and 1 party differences.</b> The result card lists <b>Demo Customer 004</b> with a difference of <b>-500</b>. This is good news: it proves the check <i>can</i> see a difference. Tally knows about a payment the program does not.')
    d.step('Click ' + U('Pull vouchers entered in Tally') + '. Wait about twenty seconds.',
           see='<b>Scanned 2102 Tally vouchers: 1 new imported (1 Receipt), 2101 already known, 1 bill settlements applied.</b>')
    d.step('Check the money: ' + U('Parties') + ' → search ' + K('Demo Customer 004'),
           see='<b>Outstanding</b> is now <b>37,382.95</b> (it was 37,882.95: the 500 was taken off).')
    d.step('Tally Sync → ' + U('Reconcile with Tally') + ' again.', see='<b>0 stock and 0 party differences</b> again.')
    d.step('Click ' + U('Pull vouchers entered in Tally') + ' once more.', see='<b>0 new imported</b>. The program never makes copies, however many times you ask.')
    d.sub('Who owes us, and whom do we owe?')
    d.step('Click ' + U('Outstanding') + '. The tab ' + U('Receivable') + ' is open.',
           see='A table <b>Customer ageing</b> with columns Not due, 1-30, 31-60, 61-90, 90+, Total, and under it <b>Open bills</b>. <b>Demo Customer 004</b> is in the table with a total of about <b>37,383</b>.',
           img=IMGTAG('s09_outstanding.jpg', 'Outstanding money by customer, sorted by the biggest debt, and below it every open bill. (This picture was taken before Arjun recorded the 500 payment.)'))
    d.step('In the box at the top right of <b>Open bills</b> choose ' + U('Overdue') + '.',
           see='Only bills past their due date; each has a red <b>Overdue</b> tag and a number of days. Switch back to <b>All open</b>.')
    d.step('Click the tab ' + U('Payable') + '.',
           see='<b>Demo Supplier 001</b> shows a total of <b>9,471</b> (the 7,896 from Chapter 4 plus the 1,575 for the new jogger).')
    d.step('Click ' + U('Export Excel') + ' (top right).',
           see='A file <b>outstanding.xlsx</b> appears in your Downloads folder. Open it: columns <b>bill_reference, party_name, bill_kind, invoice_date, due_date, original_total, remaining, status, days_overdue</b>.')
    d.sub('How much tax?')
    d.step('Click ' + U('GST') + '. At the top, set ' + U('From') + ' and ' + U('To') + ' to the same day. For ' + U('From') + ': ' + DATE_HOW + ' Then do the same for ' + U('To') + '.',
           see='The four boxes show only the story day: <b>Outward taxable ₹ 2,636</b>, <b>Output tax ₹ 132</b> (CGST 30 · SGST 30 · IGST 72), <b>Input tax credit ₹ 451</b>, <b>Net GST payable ₹ -319</b> (a minus means the shop gets money back, because it bought more than it sold). The tables show a single <b>5%</b> row: outward <b>2,636.00 · 30.00 · 30.00 · 71.80</b>, inward <b>9,020.00 · 225.50 · 225.50 · 0.00</b>.',
           img=IMGTAG('s10_gst.jpg', 'GST for the story day, 31 August 2025. The boxes round to whole rupees; the tables show exact paise.'),
           tip='Outward = sales minus credit notes: 2,000 + 1,000 + 436 − 800 = 2,636. Inward = purchases minus debit notes: 9,400 + 1,500 − 1,880 = 9,020.')
    d.step('Click the tab ' + U('HSN summary') + '.', see='One row: HSN <b>6103</b>, pcs, 5%, quantity <b>13</b> (10 + 5 − 4 + 2 = 13), taxable <b>2,636.00</b>, CGST 30.00, SGST 30.00, IGST 71.80.')
    d.step('Click the tab ' + U('Register') + '. It opens on <i>Outward</i>.',
           see='Four rows: <b>S7-CN-000001</b> Credit Note (20 / 20 / 0), <b>S7-SAL-000001</b> (50 / 50 / 0), <b>S7-SAL-000002</b> (0 / 0 / 50) and <b>S7-SAL-000003</b> Demo IMS Test Traders (0 / 0 / 21.80). Change the small box in the card to <b>Inward</b>: three rows, <b>S7-DN-000001</b> (47 / 47 / 0), <b>S7-PUR-000001</b> (235 / 235 / 0) and <b>S7-PUR-000002</b> (37.5 / 37.5 / 0).')
    d.step('Click the tab ' + U('Missing GSTIN') + '.',
           see='A long list of the demo customers and suppliers that have no tax number (about <b>140</b>). <b>Demo IMS Test Traders is not in it</b>, because Rahul gave it a GSTIN. A real company would collect these numbers before filing returns.')
    d.step('Click ' + U('Export summary') + ' (top right), then on the Register tab click ' + U('Excel') + '.',
           see='Two files in Downloads: <b>gst-summary.xlsx</b> (three sheets: Outward by rate, Inward (ITC), HSN summary) and <b>gst-register.xlsx</b>. The numbers in the files equal the numbers on the screen.',
           tip='This program <b>prepares</b> tax figures for the accountant; it does not file returns with the government.')
    d.sub('Reports')
    d.step('Click ' + U('Reports') + '. On the tab ' + U('Sales analysis') + ' set ' + U('Group by') + ' to <b>size</b>, then <b>colour</b>, then <b>style</b>, then <b>category</b>.',
           see='A horizontal bar chart each time (for example sizes S, M, L, XL, XXL). The figures cover the demo months plus today\'s sales.')
    d.step('Click the tab ' + U('Stock by category') + '.', see='A row for each of Capri, Lower, Packing, Raw Material, Scrap, Shorts and WIP with item count, quantity, value and low-stock count.')
    d.step('Click the tab ' + U('Low stock') + '.', see='<b>5</b> items now (the original 4 and <b>Demo IMS Test Jogger</b>, which has 10 pieces and a reorder level of 10).')
    d.step('Click the tab ' + U('Slow movers') + '.', see='A list of finished goods that have stock but no sale for 90 days (about 19). It is fine if the number is slightly different.')
    d.end_chapter(['Two documents failed with Tally\'s own message', 'Push new masters fixed them: 12 sent, 0 failed', 'Reconcile said 0 stock and 0 party differences (328 items, 141 parties)', 'The preview showed 12 test vouchers in Tally', 'The receipt created a difference of -500, the pull fixed it', 'Customer 004 outstanding is 37,382.95', 'Supplier 001 payable is 9,471', 'GST: 2,636 outward, 132 output tax, 451 input credit', 'Register, HSN summary and the three Excel files matched', 'Reports all opened'])

    # ------------------------------------------------------------------ CHAPTER 6
    d.chapter('c6', 6, 'Meera looks after the people', 'Meera, the owner (administrator)', LG('admin'), 30,
        'In the evening a new salesperson joins the company. Meera gives them a login, and then checks what happens when somebody makes a mistake or leaves: '
        'a weak password, a forgotten password (typed wrong again and again) and an employee who is sacked while still signed in.',
        'Adding a person safely, the forced password change, password rules, the lock after five wrong passwords, the unlock by the administrator, ending a person\'s access immediately, and the audit trail.')
    signin_steps(d, 'admin', 'Meera')
    d.step('Click ' + U('Admin') + ' → tab ' + U('Users') + '. In the box <b>Add user</b> at the bottom fill in: ' + U('Username') + ' ' + K('story.newhire') + ', ' + U('Role') + ' <b>sales</b>, and in ' + U('Temporary password') + ' the weak word ' + K('weak') + '. Click ' + U('Create') + '.',
           see='A red message: <b>Password must be at least 10 characters</b>.')
    d.step('Change the password box to ' + K('onlyletterslong') + ' and click ' + U('Create') + '.', see='A red message: <b>Password must contain both letters and numbers</b>.')
    d.step('Change the password box to ' + K('Welcome-Start-2026') + ' and click ' + U('Create') + '.',
           see='A green message <b>User created</b>. The list now has <b>story.newhire</b>, role sales, with a yellow tag <b>must change password</b>.')
    d.sub('The new person\'s first day')
    d.step('Open a <b>private window</b>: press <b>Ctrl+Shift+N</b> (Chrome or Edge). In it open ' + K('http://localhost:4000') + ' and sign in with username ' + K('story.newhire') + ' and password ' + K('Welcome-Start-2026'),
           see='Instead of the Dashboard you see <b>Change password</b> and the words <b>You must choose a new password before continuing.</b> Nothing else in the program opens until this is done.',
           img=IMGTAG('s13_force.jpg', 'The forced password change screen. Anyone whose password was set by somebody else must choose their own.'))
    d.step('Type the old password ' + K('Welcome-Start-2026') + ' in <b>Current password</b>, ' + K('short1') + ' in both new boxes, click ' + U('Change password') + '.', see='Red: <b>Password must be at least 10 characters</b>.')
    d.step('Now ' + K('onlyletterslong') + ' in both new boxes.', see='Red: <b>Password must contain both letters and numbers</b>.')
    d.step('Now type ' + K('Blue-Harbour-4417') + ' in the first new box and a <u>different</u> text in the second, for example ' + K('Blue-Harbour-4418') + '.', see='Red: <b>The new passwords do not match</b>.')
    d.step('Fix the second box so both say ' + K('Blue-Harbour-4417') + ' and click ' + U('Change password') + '.',
           see='The Dashboard opens. The menu has <b>no Admin</b> item and at the bottom left it says <b>story.newhire (sales)</b>. Stay in this window for the next step.')
    d.sub('Five wrong passwords')
    d.step('In the private window click ' + U('Sign out') + '. On the sign-in page type username ' + K('story.newhire') + ' and a <u>wrong</u> password such as ' + K('wrong-password-1') + '. Click ' + U('Sign in') + '. Do this <b>five times</b>.',
           see='Each time the red message: <b>Invalid username or password, or the account is temporarily locked</b>.')
    d.step('Now the <u>right</u> password ' + K('Blue-Harbour-4417') + '.',
           see='Still refused with the same red message: the account is locked for 15 minutes. (The message is the same as for a wrong name, so a stranger cannot learn which names exist.)')
    d.step('In the first window (Meera) click ' + U('Admin') + ' → ' + U('Users') + ' and press <b>F5</b> to reload.',
           see='<b>story.newhire</b> now has a red tag <b>locked</b>.')
    d.step('Click ' + U('Set password') + ' on the row of <b>story.newhire</b>. A small box asks for a new temporary password. Type ' + K('Temp-Counter-2026') + ' and click <b>OK</b>.',
           see='A green <b>Password changed</b>. The row shows <b>must change password</b> again and the <b>locked</b> tag is gone.',
           tip='Setting a password unlocks the account and makes the person choose a new password again at their next sign-in.')
    d.step('In the private window sign in with ' + K('story.newhire') + ' / ' + K('Temp-Counter-2026') + '. Choose ' + K('Blue-Harbour-4417') + ' as the new password (twice).',
           see='The Dashboard opens again. Leave this window open and signed in.')
    d.sub('Someone is sacked')
    d.step('In Meera\'s window click ' + U('Disable') + ' on the row of <b>story.newhire</b>.', see='The row shows a red <b>disabled</b> tag.')
    d.step('In the private window click any item in the menu, for example ' + U('Items & Stock') + '.',
           see='Within a second you are taken back to the sign-in page. A disabled person is thrown out <b>immediately</b>, even while signed in. Try signing in again: refused. Close the private window.')
    d.step('In Meera\'s window click the tab ' + U('Audit log') + '.',
           see='Recent lines (newest first) include <b>create</b> (the new user), <b>password-changed</b>, several <b>login-failed</b>, <b>login-while-locked</b>, <b>update</b> (the unlock and the disable) and the day\'s <b>tally-push</b> / <b>tally-pull</b> actions by the accountant. Every move is recorded.')
    d.end_chapter(['Weak passwords were refused when adding a person', 'The new person was forced to change their password', 'Short, letters-only and non-matching passwords were refused', 'Five wrong passwords locked the account, even the right one failed', 'Set password unlocked it and forced another change', 'Disabling a person threw them out at once', 'The audit log recorded all of it'])

    # ------------------------------------------------------------------ CHAPTER 7
    d.chapter('c7', 7, 'The safety copy and the health check', 'Meera, the owner (administrator)', 'at the PowerShell window', 10,
        'Before locking up, Meera does what every careful owner does: she makes a safety copy of all the data and checks that the program is running on its own.',
        'That a backup can be made, that the backup really works, and that the program runs as a background service.')
    d.step('Go to the PowerShell window (the one in <b>D:\\STYL07\\app&gt;</b>). Paste and press <b>Enter</b>:' + CMD('npm run backup'),
           see='<b>Backup written: D:\\STYL07\\app\\backups\\stylo7-…dump (… KB, 119 objects, sha256 …)</b>.')
    d.step('Check that the copy really works. Paste and press <b>Enter</b>:' + CMD('npm run backup:verify'),
           see='Lines beginning <b>Verified</b> and <b>restored row counts</b> with numbers, and the sentence <b>Backup matches the live database.</b>',
           tip='This command builds the data back from the copy into a scratch space, compares the numbers with the live data, and throws the scratch space away. A copy that has never been tested is only a hope.')
    d.step('Check the program is running on its own. Paste and press <b>Enter</b>:' + CMD('Get-Service stylo7ims.exe'),
           see='A line with the name <b>stylo7ims.exe</b>, Status <b>Running</b>.',
           tip='This means the program starts by itself when the computer starts and restarts itself within seconds if it ever crashes. You do not have to start it by hand.')
    d.end_chapter(['Backup written', 'Backup matches the live database', 'The service is Running'])


    # ------------------------------------------------------------------ CHAPTER 8 (history, corrections, cancel after Tally, safety nets)
    d.chapter('c8', 8, 'The history book and the safety nets', 'Sunita (store), Rahul (sales), Arjun (accounts)', LG('store'), 40,
        'It is the end of the day and Sunita counts the shelf: <b>two pieces of the grey lower are damaged</b>. She must correct the stock <i>and</i> leave a clear reason, because the owner wants to see, for every piece that ever moved, who moved it and why. '
        'Then Rahul realises he sold something to the wrong customer after it had already gone to Tally. In the old days that was a nightmare. Today he cancels it and the system tidies Tally too.',
        'That every change to stock leaves a permanent line in the history; that corrections need a reason; that a cancelled document is reversed (never erased) in both the stock program and Tally; and that the number of pieces shown is the same everywhere.')
    d.sub('Part A: the history book (Sunita)')
    signin_steps(d, 'store', 'Sunita', 'The menu now has a <b>Stock history</b> entry under <b>STOCK</b>. ')
    d.step('Click ' + U('Stock history') + ' in the menu.',
           see='A table titled <b>Stock history</b>: every change to stock, newest first, with the date, the product, a coloured tag saying <b>what</b> happened (Sale, Purchase, Production in, Sent to job work, Adjustment ...), the document number, the <b>Change</b> (red minus, green plus) and the <b>Balance</b> after that change.',
           img=IMGTAG('s17_history.jpg', 'Stock history: every move in or out, newest first. Nothing in it can be edited or deleted.'),
           tip='This is the "transaction history" of the stock. A sale, a purchase, a return, material sent for job work and production all appear here by themselves; nobody types these lines.')
    d.step('Click the ' + U('Type') + ' box and choose ' + U('Sale') + '.', see='Only sales remain. Choose <b>All types</b> again afterwards.')
    d.step('In ' + U('Search item or document') + ' paste ' + K('Sport XL Grey') + '.',
           see='Only the movements of <b>Demo Lower Sport XL Grey</b>. The top line is the last thing that happened to it today (your sale to the new customer, <b>−2</b>). The <b>Balance</b> column of the top line equals the stock number on the Items screen.')
    d.sub('Part B: Sunita corrects the stock')
    d.step('Click ' + U('Items & Stock') + ', paste ' + K('Sport XL Grey') + ' in the search box and click the product. In the window, click ' + U('Adjust stock') + ' (top right of the history table).',
           see='A small window <b>Adjust stock</b> with the product name and <b>in stock</b> already filled in.', img=IMGTAG('s18_adjust.jpg', 'The adjustment window. It says exactly what the new stock will be before you save.'))
    d.step('Leave <b>Stock is LESS than the books (remove)</b>. In ' + U('Quantity') + ' type ' + K('2') + '. In ' + U('Reason') + ' choose ' + U('Damaged') + '. For ' + U('Date') + ' use 08/31/2025 (see Chapter 0). In ' + U('Note') + ' paste ' + K('IMS test damaged'),
           see='A lilac line: <b>Stock of Demo Lower Sport XL Grey will go from 257.000 to 255.000.</b>',
           tip='Every adjustment must have a reason from the list. This is what lets the owner tell "we sold it" from "we lost it".')
    d.step('Before saving, try to cheat: change ' + U('Quantity') + ' to ' + K('99999') + '.',
           see='A red sentence <b>You cannot remove more than is in stock</b> and the <b>Save adjustment</b> button turns grey. Put the quantity back to <b>2</b>.')
    d.step('Click ' + U('Save adjustment') + '.',
           see='The window closes. In the history table the top line now reads <b>Adjustment (−)</b>, document <b>S7-ADJ-000001</b>, change <b>−2.000</b>, balance <b>255.000</b>, and in the last column <b>Damaged · test.store</b>.',
           warn='A red message instead? Read it: it tells you in plain words what to fix. Nothing was saved.')
    d.step('Click ' + U('Stock history') + ' in the menu. In the ' + U('Type') + ' box you will now find ' + U('Adjustment (−)') + '. Choose it.',
           see='One line, the one you just made. This is how the owner reviews all corrections in one place.')
    d.sub('Part C: only the right people may correct stock (Rahul)')
    d.step('Sign out and sign in as ' + LG('sales') + '. Click ' + U('Stock history') + '.',
           see='The same table, but <b>no Adjust stock button</b>. Rahul can look but not change.')
    d.sub('Part D: a sale goes to the wrong customer (Rahul)')
    d.step('Click ' + U('Sales') + ' then ' + U('New Sales') + '. Date 08/31/2025. Customer: choose ' + U('Demo Customer 004') + '. Narration: ' + K('IMS test cancel me') + '. Add the item ' + K('Sport XL Grey') + ', quantity <b>1</b>, rate <b>218</b>. Click ' + U('Save Sales') + '.',
           see='A green line <b>Created S7-SAL-…: taxable ₹ 218.00, GST ₹ 10.90, total ₹ 228.90</b>. The Tally tag is <b>pending</b>.')
    d.step('Wait about <b>half a minute</b> and press <b>F5</b>. The Tally tag of that sale turns <b>sent</b> (green).',
           see='<b>sent</b> means the document is now inside Tally.',
           tip='If it stays yellow for more than two minutes, Tally is probably closed or showing a pop-up. Look at the coloured chip at the top right of the page: it tells you the state of the connection in words.')
    d.step('Click that sale to open it, then click the red ' + U('Cancel voucher') + ' button at the bottom right.',
           see='A question window: <b>Cancel S7-SAL-…?</b> It says the stock goes back, the bill is removed, and a yellow note: <b>This document is already in Tally. It will be deleted from Tally automatically within a minute</b>. There is a box <b>Reason</b>.')
    d.step('In ' + U('Reason') + ' type ' + K('IMS test wrong customer') + ' and click ' + U('Yes, cancel it') + '.',
           see='The window closes. In the list the sale shows <b>cancelled</b> (red). Open it again: a red banner says who cancelled it and why.',
           img=IMGTAG('s19_cancel.jpg', 'Cancelling asks for a reason and tells you what will happen in Tally.'))
    d.step('Click ' + U('Stock history') + ' and search ' + K('Sport XL Grey') + '.',
           see='<b>Two</b> lines for that sale: <b>Sale −1.000</b> and, above it, <b>Cancelled (reversal) +1.000</b> with the reason you typed. Neither line was erased: the history keeps the truth, and the two cancel out. The balance is back to <b>255.000</b>.')
    d.sub('Part E: Tally follows (Arjun)')
    d.step('Sign in as ' + LG('accounts') + '. Click ' + U('Tally Sync') + '. Wait half a minute (or click ' + U('Send queued vouchers now') + ').',
           see='In the list of sent documents you find the <b>S7-ADJ-000001</b> (the damaged pieces) and the sale\'s <b>delete</b> as <b>sent</b>. The chip at the top right says <b>Tally in sync</b>.')
    d.step('Click ' + U('Reconcile with Tally') + '.',
           see='<b>0 stock differences, 0 party differences.</b> The stock program and Tally agree to the last piece, even after the correction and the cancelled sale.',
           warn='A difference of a few pieces right after you saved something just means Tally has not received it yet: send the queue and reconcile again.')
    d.step('<b>Optional, in Tally:</b> in TallyPrime press <b>Alt+G</b> (Go To), type ' + K('Stock Summary') + ' and press <b>Enter</b>, open <b>Demo Lower Sport XL Grey</b>.',
           see='The closing quantity is the same as in the stock program (255). You will not find the cancelled sale there: it was deleted.')
    d.sub('Part F: what protects you (nothing to click, just read)')
    d.step('These protections work all the time and are checked by the automatic tests of the program (more than a hundred checks, all passing):'
           '<ul><li><b>No double documents.</b> Pressing Save twice, a slow network, or a crash in the middle of sending can never put the same invoice into Tally twice: the program first asks Tally whether the number is already there.</li>'
           '<li><b>All or nothing.</b> A sale with five lines either saves completely (stock, tax, bill, queue) or not at all. A failure halfway leaves no half-finished paper.</li>'
           '<li><b>Nothing is erased.</b> Stock history cannot be edited or deleted, even by the database administrator without deliberately removing the protection.</li>'
           '<li><b>Tally changes are noticed.</b> If somebody <i>changes</i> or <i>deletes</i> a document directly in Tally, the app (by itself within about 20 seconds, or with the button) mirrors it: the old version is cancelled in the stock program, with a reversal line in the history, and the new version is imported. Sudden mass deletions are refused as a safety measure.</li>'
           '<li><b>A backup is taken before every upgrade</b> of the database, and the original demo data is kept untouched in a separate read-only copy.</li></ul>')
    d.end_chapter(['Stock history lists sales, purchases and production by itself', 'The adjustment showed the new stock before saving and refused 99999', 'The sales login has no Adjust stock button', 'A sent sale was cancelled with a reason and showed two lines in the history', 'Tally deleted the cancelled sale and Reconcile said 0 and 0'])

    # ------------------------------------------------------------------ CHAPTER 9
    d.chapter('c9', 9, 'Closing the shop', 'You (the tester)', 'test.admin', 15,
        'The day is over. The owner reads the evening numbers, and then the cleaner puts everything away: all the test papers are removed from Tally and from the program, '
        'so that tomorrow the shop is exactly as it was this morning.',
        'The end-of-day figures, and that the one-command clean-up really restores both systems.')
    d.step('Sign in as ' + K('test.admin') + ' / ' + K('Stylo7-Admin-2026') + ' if you are not already (see Chapter 1). Look at the ' + U('Dashboard') + '.',
           see='<b>Low-stock items 5</b>, and the box <b>Tally outbox</b> shows <b>0</b> waiting, with a small link reading <b>sent</b> and a number (12 if you skipped Chapter 8, a few more if you did it). <b>Receivables</b> and <b>Payables</b> have changed a little from the morning because of the day\'s business.')
    d.step('Go to PowerShell and paste. Wait one to two minutes while it works:' + CMD('npm run test-cleanup'),
           see='A list of what it deleted from Tally, line by line: <b>deleted Receipt …: ok</b>, <b>deleted Credit Note …: ok</b>, <b>deleted Sales …: ok</b> and so on for <b>13 vouchers</b> (your 12 documents and the payment), then <b>deleted stockitem Demo IMS Test Jogger: ok</b> and <b>deleted ledger Demo IMS Test Traders: ok</b>. Then <b>Resetting the app to the clean demo data</b>, <b>Removed the story.newhire account.</b>, the pulled numbers, <b>reconcile: 0 stock differences, 0 party differences</b> and the last line <b>ALL CLEAN: Tally and the app are back to the original demo data and agree.</b>',
           warn='If a line says FAILED, the program stops before it resets, so both systems stay in step. Read the message, fix that item in Tally by hand (open it and press <b>Alt+D</b> to delete) and run the command again.')
    d.step('Prove it. Paste:' + CMD('npm run test-cleanup:preview'), see='<b>Tally holds 2089 vouchers. Test data found: 0 voucher(s), 0 stock item(s), 0 ledger(s).</b>')
    d.step('Reload the browser page (<b>F5</b>) and sign in again if asked. ' + U('Dashboard'),
           see='Back to the morning: <b>Low-stock items 4</b>, <b>Items tracked 327</b>, <b>Receivables ₹ 16,07,512</b>.')
    d.step('Optional, only when you are completely finished testing for good: remove the four test logins (their passwords are printed in this guide, so they are not secret). Paste:' + CMD('npm run test-users:remove'),
           see='<b>Removed 4 test account(s).</b> The program then has only the four original logins, which need new passwords from the owner.',
           tip='You can bring the test logins back at any time with ' + K('npm run test-users') + '.')
    d.end_chapter(['The evening Dashboard showed 5 low-stock items and nothing waiting for Tally', 'The clean-up ended with ALL CLEAN', 'The preview showed 0 test data', 'The Dashboard was back to the morning figures'])
    return d
