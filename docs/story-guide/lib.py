# Helpers + CSS for the story guide generator
import html, base64, os

BASE = os.path.dirname(os.path.abspath(__file__))
IMG = os.path.join(BASE, 'img')

def esc(t): return html.escape(t, quote=False)
def K(t): return f'<span class="kb">{esc(t)}</span>'          # text you type or paste
def U(t): return f'<b class="ui">{esc(t)}</b>'                 # a button / menu / box name as it appears on screen
def N(t): return f'<b>{esc(t)}</b>'
def CMD(t): return f'<div class="cmd"><span class="prompt">PS&gt;</span> {esc(t)}</div>'

DATE_HOW = ('Click on the <b>month</b> part of the date box (the first two digits, for example the <b>12</b> of 12/21/2026), '
            'then type these digits one after another on the keyboard: ' + K('08312025') + '. The box must now read '
            '<b>08/31/2025</b>. <i>(If your box shows the day first, like dd/mm/yyyy, type</i> ' + K('31082025') + ' <i>instead.)</i>')

def IMGTAG(name, caption, width=None):
    with open(os.path.join(IMG, name), 'rb') as f:
        b64 = base64.b64encode(f.read()).decode()
    w = f' style="max-width:{width}"' if width else ''
    return f'<figure><img src="data:image/jpeg;base64,{b64}"{w}><figcaption>{caption}</figcaption></figure>'

class Doc:
    def __init__(self):
        self.parts = []          # html pieces in the body, after the front matter
        self.toc = []            # (id, label, title, who)
        self.ch = 0
        self.n = 0
        self.steps_by_ch = {}

    def chapter(self, cid, number, title, who, login, minutes, story, goal):
        self.ch = number; self.n = 0
        self.toc.append((cid, number, title, who))
        self.parts.append(
            f'<section class="chapter" id="{cid}"><div class="kicker">Chapter {number}</div><h1>{esc(title)}</h1>'
            f'<div class="rolebar"><div><span class="lbl">Who</span>{who}</div>'
            f'<div><span class="lbl">Sign in as</span>{login}</div>'
            f'<div><span class="lbl">Time</span>about {minutes} minutes</div></div>'
            f'<div class="story"><span class="tag">The story</span>{story}</div>'
            f'<div class="goal"><span class="tag">What we are checking</span>{goal}</div>')

    def sub(self, title):
        self.parts.append(f'<h2>{esc(title)}</h2>')

    def story(self, text):
        self.parts.append(f'<div class="story small"><span class="tag">The story</span>{text}</div>')

    def step(self, do, see=None, tip=None, warn=None, img=None):
        self.n += 1
        self.steps_by_ch[self.ch] = self.n
        s = f'<div class="step"><div class="sn"><span class="tickbox"></span><span class="num">{self.ch}.{self.n}</span></div><div class="sb"><p class="do">{do}</p>'
        if see: s += f'<div class="see"><span class="tag">You should see</span>{see}</div>'
        if tip: s += f'<div class="tip"><span class="tag">Tip</span>{tip}</div>'
        if warn: s += f'<div class="warn"><span class="tag">If it looks different</span>{warn}</div>'
        if img: s += img
        s += '</div></div>'
        self.parts.append(s)

    def end_chapter(self, checklist):
        items = ''.join(f'<li><span class="tickbox"></span>{c}</li>' for c in checklist)
        self.parts.append(f'<div class="check"><div class="ct">Chapter {self.ch} finished? Tick what worked.</div><ul>{items}</ul>'
                          f'<div class="result">Result: <span class="tickbox"></span> All passed &nbsp;&nbsp; <span class="tickbox"></span> Something failed (write the step number): ____________________</div></div></section>')

    def raw(self, h): self.parts.append(h)

CSS = r'''
@page { size: A4; margin: 17mm 15mm 19mm 15mm; }
@page cover { margin: 0; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 10.6pt/1.5 "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1e293b; }
h1 { font-size: 25pt; line-height: 1.15; margin: 0 0 8pt; color: #1e1b4b; }
h2 { font-size: 14.5pt; margin: 18pt 0 6pt; color: #312e81; border-bottom: 2px solid #c7d2fe; padding-bottom: 3pt; break-after: avoid; }
h3 { font-size: 11.5pt; margin: 12pt 0 4pt; color: #3730a3; break-after: avoid; }
p { margin: 0 0 6pt; }
.cover { page: cover; break-after: page; height: 297mm; background: #1e1b4b; color: #fff; padding: 42mm 24mm 24mm; position: relative; }
.cover .brand { font-size: 13pt; letter-spacing: .25em; text-transform: uppercase; color: #a5b4fc; }
.cover h1 { color: #fff; font-size: 40pt; margin: 14mm 0 5mm; line-height: 1.08; }
.cover .sub { font-size: 16pt; color: #e0e7ff; max-width: 150mm; }
.cover .cast { position: absolute; left: 24mm; right: 24mm; bottom: 38mm; display: flex; gap: 8mm; }
.cover .cast div { flex: 1; background: rgba(255,255,255,.1); border-radius: 8pt; padding: 8pt 10pt; font-size: 10pt; color: #c7d2fe; }
.cover .cast b { display: block; color: #fff; font-size: 12pt; margin-bottom: 2pt; }
.cover .foot { position: absolute; left: 24mm; bottom: 20mm; font-size: 10pt; color: #a5b4fc; }
.front h1 { margin-top: 0; }
.front { break-before: page; }
.box { border: 1.5px solid #c7d2fe; background: #f5f7ff; border-radius: 8pt; padding: 9pt 12pt; margin: 8pt 0; }
.box.legend > div { margin: 5pt 0; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 10pt; }
th { text-align: left; background: #eef2ff; color: #3730a3; padding: 5pt 7pt; border: 1px solid #c7d2fe; font-size: 9.5pt; }
td { padding: 5pt 7pt; border: 1px solid #e2e8f0; vertical-align: top; }
tr { break-inside: avoid; }
.kb { font-family: Consolas, "Courier New", monospace; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 4pt; padding: 0 4pt; font-size: 10pt; color: #3730a3; word-break: break-all; }
b.ui { background: #fef9c3; border-radius: 3pt; padding: 0 3pt; font-weight: 600; }
table.team td .kb { white-space: nowrap; word-break: normal; }
.cmd { font-family: Consolas, "Courier New", monospace; background: #0f172a; color: #e2e8f0; border-radius: 6pt; padding: 7pt 10pt; margin: 5pt 0; font-size: 10pt; word-break: break-all; }
.cmd .prompt { color: #60a5fa; }
.tickbox { display: inline-block; width: 11pt; height: 11pt; border: 1.6px solid #64748b; border-radius: 3pt; vertical-align: -1.5pt; margin-right: 5pt; background: #fff; }
.chapter { break-before: page; }
.kicker { text-transform: uppercase; letter-spacing: .18em; color: #6366f1; font-size: 10pt; font-weight: 700; }
.rolebar { display: flex; gap: 8pt; margin: 4pt 0 9pt; }
.rolebar > div { flex: 1; background: #1e1b4b; color: #e0e7ff; border-radius: 7pt; padding: 6pt 10pt; font-size: 10pt; }
.rolebar .lbl { display: block; font-size: 8pt; letter-spacing: .12em; text-transform: uppercase; color: #a5b4fc; }
.rolebar .kb { background: #312e81; border-color: #4f46e5; color: #fff; }
.story, .goal, .see, .tip, .warn { border-radius: 7pt; padding: 7pt 10pt; margin: 6pt 0; }
.story { background: #fff7ed; border: 1.5px solid #fdba74; font-style: italic; }
.story.small { font-size: 10pt; }
.goal { background: #eff6ff; border: 1.5px solid #93c5fd; }
.see { background: #ecfdf5; border: 1.5px solid #6ee7b7; }
.tip { background: #f0f9ff; border: 1.5px solid #7dd3fc; }
.warn { background: #fffbeb; border: 1.5px solid #fcd34d; }
.tag { display: inline-block; margin-right: 7pt; padding: 0 6pt; border-radius: 4pt; font-size: 7.8pt; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; font-style: normal; color: #fff; vertical-align: 1pt; }
.story .tag { background: #ea580c; } .goal .tag { background: #2563eb; } .see .tag { background: #059669; } .tip .tag { background: #0284c7; } .warn .tag { background: #d97706; }
.step { display: flex; gap: 10pt; margin: 9pt 0; break-inside: avoid; }
.sn { flex: none; width: 42pt; text-align: center; padding-top: 1pt; }
.sn .num { display: block; margin-top: 3pt; background: #e0e7ff; color: #4338ca; font-weight: 700; font-size: 9.5pt; border-radius: 10pt; padding: 1pt 0; }
.sn .tickbox { margin: 0; }
.sb { flex: 1; min-width: 0; }
.do { font-size: 11pt; }
figure { margin: 7pt 0 3pt -52pt; width: calc(100% + 52pt); break-inside: avoid; }
figure img { width: 100%; max-width: none; border: 1px solid #cbd5e1; border-radius: 5pt; display: block; box-shadow: 0 1px 4px rgba(0,0,0,.15); }
figcaption { font-size: 8.8pt; color: #64748b; margin-top: 3pt; font-style: italic; }
.check { break-inside: avoid; margin-top: 14pt; border: 2px dashed #94a3b8; border-radius: 9pt; padding: 8pt 12pt; background: #f8fafc; }
.check .ct { font-weight: 700; color: #334155; margin-bottom: 4pt; }
.check ul { list-style: none; margin: 0 0 6pt; padding: 0; } .check li { margin: 3pt 0; }
.check .result { border-top: 1px solid #cbd5e1; padding-top: 6pt; font-size: 10pt; }
.toc td { border: 0; border-bottom: 1px dotted #cbd5e1; padding: 5pt 4pt; font-size: 11pt; }
.toc td.pg { text-align: right; width: 30pt; font-weight: 700; color: #4338ca; }
.toc td.who { color: #64748b; font-size: 9.5pt; }
.pagebreak { break-before: page; }
.small { font-size: 9.6pt; }
.num2 td:nth-child(n+2) { white-space: nowrap; }
.big { font-size: 13pt; }
.warnbig { background:#fef2f2; border:2px solid #fca5a5; border-radius:8pt; padding:8pt 12pt; margin:8pt 0; }
ul.plain { margin: 3pt 0 6pt 16pt; padding: 0; } ul.plain li { margin: 2pt 0; }
'''
