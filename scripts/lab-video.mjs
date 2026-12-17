// How-to video for the lab module: the vet's lab request, the lab doctor's account, the lab extranet upload, the
// results in the pet's record, and results entered by hand. Recorded from the real app and the real lab extranet
// against a local clinic server with the demo data, with captions, a visible pointer and chapter cards drawn on the page.
//
// Usage: npm run build && npm run build:cloud && npm run lab-video            → both languages
//        xvfb-run -a -s "-screen 0 1920x1200x24" node scripts/lab-video.mjs ar [outDir]
// Writes <outDir>/lab-module-guide-<lang>.mp4 (default outDir docs/how-to), 1920×1080 H.264, no sound.
// Needs ffmpeg and a local Postgres like scripts/sync-test.mjs (VIDEO_DATABASE_URL, default
// postgres://clinic:clinic@127.0.0.1:5432/clinic_lab_video, recreated via `psql` as the postgres user).
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron: electron, chromium } = require('playwright');
const pg = require('pg');

const LANG = process.argv[2] === 'en' ? 'en' : 'ar';
const OUT = path.resolve(process.argv[3] || 'docs/how-to');
const DB = process.env.VIDEO_DATABASE_URL || 'postgres://clinic:clinic@127.0.0.1:5432/clinic_lab_video';
const PORT = 8789;
const SERVER = `http://127.0.0.1:${PORT}`;
const SITE = JSON.parse(fs.readFileSync('src/lib/clinic-info.json', 'utf8')).site?.replace(/\/+$/, '') || SERVER;
const ADMIN = { email: 'waleed@clinic.local', password: 'VideoAdmin2026', name: LANG === 'ar' ? 'د. وليد' : 'Dr. Waleed' };
const LABDOC = { name: LANG === 'ar' ? 'د. سارة نبيل' : 'Dr. Sara Nabil', lab: 'Demo Vet Lab', email: 'sara@demo-vetlab.test', password: 'Sara-Lab-2026' };
const L = JSON.parse(fs.readFileSync(`src/i18n/${LANG}.json`, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = fs.mkdtempSync(path.join(os.tmpdir(), `lab-video-${LANG}-`));
fs.mkdirSync(OUT, { recursive: true });
const TEAL = '#2e6f73';
const PURPLE = '#5b2d91';
const LOGO = `data:image/png;base64,${fs.readFileSync('src/assets/clinic-logo.png').toString('base64')}`;
// IBM Plex Sans Arabic, as the app ships it, for the lab extranet page (it relies on the PC's fonts).
const fontDir = path.dirname(require.resolve('@fontsource/ibm-plex-sans-arabic/package.json'));
const FONT_CSS = ['arabic', 'latin', 'latin-ext'].flatMap((sub) => [400, 600].map((w) => {
  const f = path.join(fontDir, 'files', `ibm-plex-sans-arabic-${sub}-${w}-normal.woff2`);
  return fs.existsSync(f) ? `@font-face{font-family:'IBM Plex Sans Arabic';font-weight:${w};font-display:block;src:url(data:font/woff2;base64,${fs.readFileSync(f).toString('base64')}) format('woff2')}` : '';
})).join('\n');

// ---------------------------------------------------------------- captions (the words on the buttons come from i18n)
const ar = LANG === 'ar';
const S = ar ? {
  coverKicker: 'عيادة رعاية الحيوان · فيديو تعليمي',
  coverTitle: 'وحدة التحاليل',
  coverSub: 'من طلب الطبيب إلى النتائج في ملف الحيوان',
  stepsTitle: 'في هذا الفيديو',
  steps: ['الطبيب يطلب التحاليل', 'حساب للمعمل (المدير، مرة واحدة)', 'المعمل يرفع التقرير على بوابة المعمل', 'النتائج تصل إلى ملف الحيوان', 'إدخال النتائج يدوياً'],
  ch: (n) => `الخطوة ${n} من 5`,
  c1: { t: 'الطبيب يطلب التحاليل', s: 'المدير أو الطبيب · من ملف الحيوان' },
  search: 'افتح ملف الحيوان: اكتب اسمه في البحث. مثالنا: لونا، قطة شيرازي نتابع وظائف الكلى عندها.',
  requestsTab: `افتح تبويب «${L.petRecord.requests}» واضغط «${L.requests.newLab}».`,
  sheet: 'هذه ورقة طلب التحاليل الخاصة بالعيادة. علّم على التحاليل المطلوبة.',
  notes: 'أضف ملاحظة للمعمل إذا لزم الأمر.',
  save: `اضغط «${L.common.save}»: يُحفظ الطلب في سجل لونا ويراه المعمل فوراً على بوابته.`,
  print: `«${L.common.print}» تطبع الورقة A4 للمالك إذا ذهب إلى معمل آخر.`,
  waiting: `الطلب في تبويب «${L.petRecord.requests}» بحالة «${L.requests.status.REQUESTED}». عندما يرسل المعمل النتائج يصبح «${L.requests.status.DONE}» تلقائياً.`,
  c2: { t: 'حساب لطبيب المعمل', s: 'المدير فقط · مرة واحدة لكل معمل' },
  settings: `${L.nav.settings} ← «${L.labAccounts.tab}»: صفحة ويب خاصة بالمعمل على خادم العيادة. المعمل لا يدخل أبداً إلى برنامج العيادة.`,
  addDoc: `اضغط «${L.labAccounts.add}» واكتب اسم الطبيب واسم المعمل وبريده الإلكتروني.`,
  create: `«${L.labAccounts.create}»`,
  invite: 'أرسل له الرابط وكلمة المرور المؤقتة عبر واتساب أو البريد. سيختار كلمة مروره عند أول دخول.',
  manage: 'من هنا أيضاً: إعادة تعيين كلمة المرور أو إيقاف الحساب في أي وقت.',
  c3: { t: 'المعمل يرفع النتائج', s: 'طبيب المعمل · على بوابة المعمل من متصفحه' },
  labLogin: 'طبيب المعمل يفتح الرابط ويدخل بالبريد وكلمة المرور المؤقتة.',
  labPw: 'في أول دخول يختار كلمة مرور خاصة به.',
  labHome: `«${L.lab.requestsTitle}»: كل طلب مفتوح مع المريض وملاحظات الطبيب.`,
  labSearch: 'ويمكنه البحث عن أي مريض برقم العميل أو الهاتف أو الاسم.',
  labPet: 'يرى ما يحتاجه فقط: المريض والتنبيهات وطلب الطبيب والنتائج السابقة. لا يرى الزيارات أو الملاحظات أو الحسابات.',
  labChoose: `الطلب محدد بالفعل. يضغط «${L.lab.chooseFile}» ويختار تقرير المعمل، أو يلتقط صورة للورقة.`,
  labRead: 'تُقرأ القيم والوحدات والمعدلات الطبيعية من التقرير هنا على جهاز المعمل، ولا يُرسل شيء لأي جهة أخرى.',
  labCheck: 'يراجع كل قيمة مع التقرير، ويصحح أو يضيف صفاً إذا لزم.',
  labSave: `«${L.lab.save}»`,
  labSent: 'تم: النتائج والتقرير وصلت إلى العيادة، والطلب أصبح «تم»، وتم إبلاغ الطبيب.',
  c4: { t: 'النتائج تصل إلى العيادة', s: 'في برنامج العيادة · خلال ثوانٍ' },
  bell: 'الجرس يضيء: وصلت نتائج لونا. اضغط الإشعار.',
  table: `تبويب «${L.petRecord.labs}»: كل قيمة في صف مع معدلها الطبيعي. القيم خارج المعدل مُعلَّمة «${L.labs.high}» أو «${L.labs.low}».`,
  source: `«أرسلها Demo Vet Lab»: و«${L.labs.openReport}» يفتح ملف PDF الذي رفعه المعمل.`,
  trend: 'اضغط اسم التحليل لترى تطوره مع الوقت. الشريط الأخضر هو المعدل الطبيعي.',
  printLab: `«${L.common.print}» تعطي تقرير تحاليل A5 بشعار العيادة للمالك.`,
  c5: { t: 'نتائج على ورق؟ أدخلها يدوياً', s: 'المدير أو الطبيب · تحاليل من معمل آخر أو داخل العيادة' },
  addResults: `اضغط «${L.labs.add}».`,
  remembered: 'اكتب اسم التحليل: الوحدة والمعدل الطبيعي المستخدمان في المرة السابقة يُملآن تلقائياً.',
  newTest: 'لتحليل جديد اكتب الوحدة والمعدل من التقرير مرة واحدة، وسيتم تذكرهما.',
  saveManual: `اضغط «${L.common.save}».`,
  correct: 'لتصحيح قيمة لاحقاً اضغط ✎. القيمة القديمة تبقى في سجل النشاط.',
  whoTitle: 'من يفعل ماذا',
  who: [
    ['المدير والطبيب', 'يطلبان التحاليل، ويدخلان النتائج ويصححانها'],
    ['المساعد', 'يرى النتائج فقط'],
    ['طبيب المعمل', 'بوابة المعمل فقط: الطلبات، ونتائج المرضى، والرفع'],
    ['المالك', 'يرى النتائج والتقرير على صفحته'],
  ],
  end: 'شكراً لكم',
} : {
  coverKicker: 'Animal Care Clinic · how-to video',
  coverTitle: 'The lab module',
  coverSub: "From the vet's request to the results in the pet's record",
  stepsTitle: 'In this video',
  steps: ['The vet asks for tests', 'An account for the lab (Admin, once)', 'The lab uploads the report on the lab extranet', "The results reach the pet's record", 'Entering results by hand'],
  ch: (n) => `Step ${n} of 5`,
  c1: { t: 'The vet asks for tests', s: "Admin or Doctor · from the pet's record" },
  search: "Open the pet's record: type the name in the search box. Our example: Luna, a Persian cat whose kidneys we follow.",
  requestsTab: `Open the “${L.petRecord.requests}” tab and press “${L.requests.newLab}”.`,
  sheet: "This is the clinic's own lab request sheet. Tick the tests you need.",
  notes: 'Add a note for the lab if needed.',
  save: `Press “${L.common.save}”: the request is kept in Luna's history and the lab sees it at once on the lab extranet.`,
  print: `“${L.common.print}” prints the A4 sheet for the owner if they go to another lab.`,
  waiting: `The request waits in the “${L.petRecord.requests}” tab as “${L.requests.status.REQUESTED}”. When the lab sends the results it becomes “${L.requests.status.DONE}” by itself.`,
  c2: { t: "The lab doctor's account", s: 'Admin only · once per lab' },
  settings: `${L.nav.settings} → “${L.labAccounts.tab}”: the lab's own web page on the clinic server. The lab never gets into the clinic app.`,
  addDoc: `Press “${L.labAccounts.add}” and enter the doctor's name, the lab's name and their email.`,
  create: `“${L.labAccounts.create}”`,
  invite: 'Send them the link and the temporary password by WhatsApp or email. They choose their own password at the first sign-in.',
  manage: 'This is also where you reset their password or switch the account off, at any time.',
  c3: { t: 'The lab uploads the results', s: "The lab doctor · on the lab extranet, in their browser" },
  labLogin: 'The lab doctor opens the link and signs in with their email and the temporary password.',
  labPw: 'At the first sign-in they choose their own password.',
  labHome: `“${L.lab.requestsTitle}”: every open request, with the patient and the vet's notes.`,
  labSearch: 'They can also find any patient by customer ID, phone or name.',
  labPet: "They see only what they need: the patient, alerts, the vet's request and earlier results. Never visits, notes or money.",
  labChoose: `The request is already selected. They press “${L.lab.chooseFile}” and pick the lab's report, or take a photo of the paper.`,
  labRead: "The values, units and normal ranges are read from the report here, on the lab's computer. Nothing is sent anywhere else.",
  labCheck: 'They check every value against the report, and correct it or add a row if needed.',
  labSave: `“${L.lab.save}”`,
  labSent: 'Done: the results and the report are at the clinic, the request is marked done and the vet has been told.',
  c4: { t: 'The results reach the clinic', s: 'In the clinic app · within seconds' },
  bell: "The bell lights up: Luna's results have arrived. Click the notification.",
  table: `The “${L.petRecord.labs}” tab: one row per value with its normal range. Values outside the range are flagged “${L.labs.high}” or “${L.labs.low}”.`,
  source: `“Sent by Demo Vet Lab”: “${L.labs.openReport}” opens the PDF the lab uploaded.`,
  trend: "Click a test's name to see how it changed over time. The green band is the normal range.",
  printLab: `“${L.common.print}” gives an A5 lab report with the clinic's logo for the owner.`,
  c5: { t: 'Results on paper? Enter them by hand', s: 'Admin or Doctor · results from another lab or an in-clinic test' },
  addResults: `Press “${L.labs.add}”.`,
  remembered: "Type the test's name: the unit and normal range used last time fill in by themselves.",
  newTest: 'For a new test, type the unit and range from the report once: they are remembered.',
  saveManual: `Press “${L.common.save}”.`,
  correct: 'To correct a value later, press ✎. The old value stays in the activity log.',
  whoTitle: 'Who does what',
  who: [
    ['Admins and Doctors', 'request tests, enter and correct results'],
    ['Assistants', 'see the results'],
    ['The lab doctor', 'only the lab extranet: requests, patients’ results, upload'],
    ['The owner', 'sees the results and the report on their page'],
  ],
  end: 'Thank you',
};

// ---------------------------------------------------------------- overlay drawn on the page (pointer, captions, cards)
function overlayInit({ accent, font, dir, swap }) {
  if (document.getElementById('gv-root')) return;
  const root = document.createElement('div');
  root.id = 'gv-root';
  root.setAttribute('dir', dir);
  root.innerHTML = `<style>
    #gv-root{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:${font};--gv:${accent}}
    #gv-root *{box-sizing:border-box}
    #gv-cursor{position:absolute;left:0;top:0;width:28px;height:28px;transform:translate(1180px,640px);transition:transform 700ms cubic-bezier(.45,.05,.25,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))}
    .gv-ripple{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid var(--gv);background:color-mix(in srgb,var(--gv) 18%,transparent);animation:gvr .65s ease-out forwards}
    @keyframes gvr{from{transform:scale(.25);opacity:1}to{transform:scale(1.35);opacity:0}}
    #gv-cap{position:absolute;left:50%;bottom:20px;transform:translate(-50%,8px);width:max-content;max-width:min(1080px,88%);display:flex;gap:14px;align-items:center;background:rgba(15,20,24,.9);color:#fff;border-radius:12px;padding:12px 22px;font-size:19px;line-height:1.55;box-shadow:0 10px 30px rgba(0,0,0,.28);opacity:0;transition:opacity .3s,transform .3s}
    #gv-cap .gv-txt{display:block;width:auto;flex:1 1 auto;white-space:normal;color:#fff}
    #gv-cap.top{bottom:auto;top:18px}
    #gv-cap.on{opacity:1;transform:translate(-50%,0)}
    #gv-cap .gv-chip{flex:none;background:var(--gv);color:#fff;border-radius:999px;font-size:14px;font-weight:600;padding:3px 11px;white-space:nowrap}
    #gv-cap .gv-chip:empty{display:none}
    #gv-ring{position:absolute;border:3px solid #f2a516;border-radius:10px;opacity:0;transition:opacity .3s;box-shadow:0 0 0 5px rgba(242,165,22,.22)}
    #gv-ring.on{opacity:1;animation:gvp 1.3s ease-in-out infinite}
    @keyframes gvp{50%{box-shadow:0 0 0 11px rgba(242,165,22,.08)}}
    #gv-card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:var(--gv);color:#fff;opacity:0;transition:opacity .5s;text-align:center;padding:60px}
    #gv-card.on{opacity:1}
    #gv-card *{color:#fff;font-family:inherit}
    #gv-card .gv-plate{background:#fff;border-radius:14px;padding:14px 22px;box-shadow:0 10px 30px rgba(0,0,0,.2);margin-bottom:10px}
    #gv-card .gv-plate img{height:92px;display:block}
    #gv-card .gv-kicker{font-size:18px;letter-spacing:.02em;opacity:.85}
    #gv-card h1{font-size:54px;font-weight:600;margin:0;line-height:1.2}
    #gv-card p{font-size:24px;margin:0;opacity:.92;max-width:900px}
    #gv-card ol{margin:10px 0 0;padding:0;list-style:none;display:grid;gap:12px;text-align:start;font-size:24px}
    #gv-card ol li{display:flex;gap:14px;align-items:center}
    #gv-card ol b{flex:none;width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.6);display:grid;place-items:center;font-size:20px}
    #gv-card table{border-collapse:collapse;font-size:23px;text-align:start;margin-top:8px}
    #gv-card td{padding:9px 18px;border-bottom:1px solid rgba(255,255,255,.25)}
    #gv-card td:first-child{font-weight:600;white-space:nowrap}
    #gv-tick{position:absolute;left:0;top:0;width:2px;height:2px;opacity:.01}#gv-tick.x{opacity:.02}
  </style>
  <div id="gv-tick"></div><div id="gv-ring"></div><div id="gv-card"></div><div id="gv-cap"><span class="gv-chip" dir="ltr"></span><span class="gv-txt"></span></div>
  <svg id="gv-cursor" viewBox="0 0 28 28"><path d="M5 3 L5 23 L10.2 18.3 L13.7 26 L17.4 24.4 L13.9 16.8 L21 16.8 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  document.documentElement.appendChild(root);
  if (swap) {
    // The demo runs against a local server; show the clinic's own address, as the app does on the real one.
    const fix = (n) => {
      if (n.nodeType === 3 && n.nodeValue.includes(swap[0])) n.nodeValue = n.nodeValue.split(swap[0]).join(swap[1]);
      else if (n.nodeType === 1) for (const c of n.childNodes) fix(c);
    };
    new MutationObserver((ms) => ms.forEach((m) => (m.type === 'characterData' ? fix(m.target) : m.addedNodes.forEach(fix)))).observe(document.body, { subtree: true, childList: true, characterData: true });
    fix(document.body);
  }
}

class Stage {
  constructor(page, accent) {
    this.page = page;
    this.accent = accent;
    this.pos = { x: 1180, y: 640 };
  }
  async install() {
    await this.page.evaluate(overlayInit, { accent: this.accent, font: "'IBM Plex Sans Arabic', system-ui, sans-serif", dir: ar ? 'rtl' : 'ltr', swap: [SERVER, SITE] });
  }
  async caption(text, { chip = '', hold, top = false } = {}) {
    await this.page.evaluate(({ text, chip, top }) => {
      const c = document.getElementById('gv-cap');
      c.querySelector('.gv-txt').textContent = text;
      c.querySelector('.gv-chip').textContent = chip;
      c.classList.toggle('top', top);
      c.classList.add('on');
    }, { text, chip, top });
    await sleep(hold ?? Math.min(9000, Math.max(2600, 1500 + text.length * 58)));
  }
  async hideCaption() {
    await this.page.evaluate(() => document.getElementById('gv-cap').classList.remove('on'));
    await sleep(300);
  }
  async card(html, ms, { keep = false } = {}) {
    await this.page.evaluate((html) => {
      const c = document.getElementById('gv-card');
      c.innerHTML = html;
      c.classList.add('on');
      document.getElementById('gv-cap').classList.remove('on');
    }, html);
    await sleep(ms);
    if (!keep) await this.uncard();
  }
  async uncard() {
    await this.page.evaluate(() => document.getElementById('gv-card').classList.remove('on'));
    await sleep(600);
  }
  async reveal(loc) {
    await loc.waitFor({ state: 'visible', timeout: 20_000 });
    const inView = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 70 && r.bottom <= innerHeight - 110;
    });
    if (!inView) {
      await loc.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await sleep(800);
    }
    return loc.boundingBox();
  }
  async moveTo(loc, { dx = 0.5, dy = 0.5 } = {}) {
    const b = await this.reveal(loc);
    const to = { x: b.x + b.width * dx, y: b.y + b.height * dy };
    const ms = Math.round(Math.min(1100, 380 + Math.hypot(to.x - this.pos.x, to.y - this.pos.y) * 0.55));
    await this.page.evaluate(({ x, y, ms }) => {
      const c = document.getElementById('gv-cursor');
      c.style.transitionDuration = `${ms}ms`;
      c.style.transform = `translate(${x - 5}px,${y - 3}px)`;
    }, { ...to, ms });
    await this.page.mouse.move(to.x, to.y, { steps: 4 }).catch(() => {});
    await sleep(ms + 120);
    this.pos = to;
    return to;
  }
  async click(loc, opts = {}) {
    const p = await this.moveTo(loc, opts);
    await this.page.evaluate(({ x, y }) => {
      const r = document.createElement('div');
      r.className = 'gv-ripple';
      r.style.left = `${x}px`;
      r.style.top = `${y}px`;
      document.getElementById('gv-root').appendChild(r);
      setTimeout(() => r.remove(), 800);
    }, p);
    await sleep(140);
    await loc.click(opts.force ? { force: true } : {});
    await sleep(opts.after ?? 450);
  }
  async type(loc, text, { delay = 75 } = {}) {
    await this.click(loc, { after: 150 });
    await loc.pressSequentially(text, { delay });
    await sleep(300);
  }
  async ring(loc, pad = 6) {
    const b = await this.reveal(loc);
    await this.page.evaluate(({ b, pad }) => {
      const r = document.getElementById('gv-ring');
      Object.assign(r.style, { left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${b.width + pad * 2}px`, height: `${b.height + pad * 2}px` });
      r.classList.add('on');
    }, { b, pad });
  }
  async unring() {
    await this.page.evaluate(() => document.getElementById('gv-ring').classList.remove('on'));
  }
  async tick() {
    await this.page.evaluate(() => document.getElementById('gv-tick')?.classList.toggle('x'));
  }
}

// ---------------------------------------------------------------- recorder: Chromium's screencast, one segment at a time
const frameDir = path.join(work, 'frames');
fs.mkdirSync(frameDir);
const rec = {
  n: 0,
  frames: [],
  ends: [],
  cur: null,
  async start(stage) {
    const cdp = await stage.page.context().newCDPSession(stage.page);
    const seg = this.ends.length;
    this.ends.push(null);
    cdp.on('Page.screencastFrame', (f) => {
      const file = path.join(frameDir, `${String(++this.n).padStart(6, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
      this.frames.push({ file, t: f.metadata.timestamp, seg });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    this.cur = { cdp, seg };
    await stage.tick();
    await sleep(200);
  },
  async stop() {
    await sleep(150);
    this.ends[this.cur.seg] = Date.now() / 1000;
    await this.cur.cdp.send('Page.stopScreencast').catch(() => {});
    await this.cur.cdp.detach().catch(() => {});
    this.cur = null;
  },
  encode(file) {
    const lines = ['ffconcat version 1.0'];
    let total = 0;
    let last = null;
    for (let s = 0; s < this.ends.length; s++) {
      const fr = this.frames.filter((f) => f.seg === s).sort((a, b) => a.t - b.t);
      fr.forEach((f, i) => {
        const d = Math.max(0.001, (i + 1 < fr.length ? fr[i + 1].t : this.ends[s]) - f.t);
        lines.push(`file '${f.file}'`, `duration ${d.toFixed(4)}`);
        total += d;
        last = f.file;
      });
    }
    lines.push(`file '${last}'`);
    const list = path.join(work, 'frames.ffconcat');
    fs.writeFileSync(list, `${lines.join('\n')}\n`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', 'scale=1920:1080:flags=lanczos,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20',
      '-movflags', '+faststart', '-metadata', `title=${S.coverTitle} — Animal Care Clinic`, file], { stdio: 'inherit' });
    return total;
  },
};

const cardHtml = {
  cover: () => `<div class="gv-plate"><img src="${LOGO}"></div><div class="gv-kicker">${S.coverKicker}</div><h1>🧪 ${S.coverTitle}</h1><p>${S.coverSub}</p>`,
  steps: () => `<h1 style="font-size:40px">${S.stepsTitle}</h1><ol>${S.steps.map((s, i) => `<li><b>${i + 1}</b>${s}</li>`).join('')}</ol>`,
  chapter: (n, c) => `<div class="gv-kicker">${S.ch(n)}</div><h1>${c.t}</h1><p>${c.s}</p>`,
  who: () => `<h1 style="font-size:40px">${S.whoTitle}</h1><table>${S.who.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`,
  end: () => `<div class="gv-plate"><img src="${LOGO}"></div><h1>${S.end}</h1><p>${S.coverTitle}</p>`,
};

// ---------------------------------------------------------------- database, server, the clinic laptop (off camera)
const procs = [];
let failed = false;
try {
  const dbName = new URL(DB).pathname.slice(1);
  execFileSync('su', ['postgres', '-c', `psql -qc 'DROP DATABASE IF EXISTS ${dbName}' && psql -qc 'CREATE DATABASE ${dbName} OWNER clinic'`], { stdio: 'inherit' });
  const pool = new pg.Pool({ connectionString: DB });
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, FILES_DIR: path.join(work, 'volume'), TZ: 'Africa/Cairo' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  procs.push(server);
  server.stdout.on('data', (d) => fs.appendFileSync(path.join(work, 'server.log'), d));
  server.stderr.on('data', (d) => fs.appendFileSync(path.join(work, 'server.log'), d));
  const until = async (fn, ms = 20_000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn().catch(() => null);
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`timed out: ${fn.toString().slice(0, 120)}`);
      await sleep(250);
    }
  };
  await until(async () => (await fetch(`${SERVER}/health`)).ok);
  // The first Admin is Dr. Waleed, in the video's language.
  await pool.query(`UPDATE rows SET data = data || jsonb_build_object('name', $1::text, 'locale', $2::text),
    versions = versions || jsonb_build_object('name', $3::text, 'locale', $3::text) WHERE tbl = 'users' AND data->>'email' = $4`,
  [ADMIN.name, LANG, `${new Date().toISOString()}|server`, ADMIN.email]);

  const dataDir = path.join(work, 'laptop');
  fs.mkdirSync(dataDir);
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', '--no-sandbox', '--force-device-scale-factor=1.5'],
    env: { ...process.env, SEED_DEMO: '1', CLINIC_DATA_DIR: dataDir, CLINIC_EXPORT_DIR: dataDir, TZ: 'Africa/Cairo' },
  });
  procs.push({ kill: () => app.close().catch(() => {}) });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1280, height: 720 });
  win.on('pageerror', (e) => console.log('app error:', String(e)));
  await win.waitForSelector('form');
  await win.locator('.server-line button.linkbtn').click();
  await win.locator('.server-edit input').fill(SERVER);
  await win.locator('.server-edit .btn.primary').click();
  await win.waitForSelector('.server-line b.ltr');
  await win.locator('input[type=email]').fill(ADMIN.email);
  await win.locator('input[type=password]').fill(ADMIN.password);
  await win.locator('form button.signin').click();
  await win.waitForSelector('.side-foot', { timeout: 30_000 });
  await until(async () => (await win.locator('.sync-badge.synced').count()) > 0, 40_000);
  if ((await win.evaluate(() => document.documentElement.lang)) !== LANG) {
    await win.getByRole('button', { name: LANG === 'en' ? 'English' : 'العربية' }).first().click();
    await sleep(500);
  }
  const go = async (hash) => {
    await win.evaluate((h) => (location.hash = h), hash);
    await sleep(500);
  };
  const luna = (await pool.query("SELECT p.id, p.data, o.data AS owner FROM rows p JOIN rows o ON o.tbl = 'owners' AND o.id = p.data->>'owner_id' WHERE p.tbl = 'pets' AND p.data->>'name' = 'Luna'")).rows[0];
  // A clean bell for the lab's notification later.
  await go('#/');
  if (await win.locator('.bell.has-unread').count()) {
    await win.locator('.bell').first().click();
    await win.locator('.bell-panel .linkbtn').first().click().catch(() => {});
    await win.locator('.bell').first().click();
  }
  const A = new Stage(win, TEAL);
  await A.install();
  await win.locator('.searchbox.big input').fill('');
  await sleep(600);

  // ============================================================ 1. the vet asks for tests
  await A.card(cardHtml.cover(), 700, { keep: true });
  await rec.start(A);
  await sleep(4600);
  await A.card(cardHtml.steps(), 7500, { keep: true });
  await A.card(cardHtml.chapter(1, S.c1), 3400);
  const chip = (n) => `${n} / 5`;
  await A.caption(S.search, { chip: chip(1), hold: 1800 });
  await A.type(win.locator('.searchbox.big input'), 'Luna', { delay: 140 });
  await sleep(2600);
  await A.click(win.locator('.search-results li', { hasText: 'Luna' }).first(), { after: 1200 });
  await A.caption(S.requestsTab, { chip: chip(1), hold: 1500 });
  await A.click(win.locator('.tabs [role=tab]', { hasText: L.petRecord.requests }), { after: 900 });
  await A.click(win.locator('.new-lab-request'), { after: 1200 });
  await A.caption(S.sheet, { chip: chip(1), hold: 2200 });
  for (const name of ['Urea (BUN)', 'Creatinine', 'ALT (GPT)', 'Phosphorus', 'Potassium']) {
    await A.click(win.locator('label.xbox').filter({ has: win.locator(`span:text-is("${name}")`) }), { after: 350 });
  }
  await sleep(600);
  await A.caption(S.notes, { chip: chip(1), hold: 1200 });
  await A.type(win.locator('.xray-write textarea').nth(1), ar ? 'متابعة وظائف الكلى. تشرب ماء أكثر من المعتاد.' : 'Kidney follow-up. Drinking more water than usual.', { delay: 45 });
  await A.caption(S.save, { chip: chip(1), hold: 1500 });
  await A.click(win.locator('.save-request'), { after: 2200 });
  await A.moveTo(win.locator('.print-btn'));
  await A.ring(win.locator('.print-btn'));
  await A.caption(S.print, { chip: chip(1) });
  await A.unring();
  await A.hideCaption();
  await go(`#/pets/${luna.id}?tab=requests`);
  await A.ring(win.locator('.request-list li').first());
  await A.caption(S.waiting, { chip: chip(1) });
  await A.unring();
  await A.hideCaption();
  await rec.stop();
  const reqId = await until(async () => (await pool.query("SELECT id FROM rows WHERE tbl = 'test_requests' AND data->>'pet_id' = $1 AND data->>'status' = 'REQUESTED'", [luna.id])).rows[0]?.id);

  // ============================================================ 2. the lab doctor's account
  await go('#/');
  await win.locator('.searchbox.big input').fill('');
  await A.card(cardHtml.chapter(2, S.c2), 700, { keep: true });
  await rec.start(A);
  await sleep(2900);
  await A.uncard();
  await A.click(win.locator(`a[href="#/settings"]`).first(), { after: 900 });
  await A.click(win.locator('.tabs button', { hasText: L.labAccounts.tab }), { after: 900 });
  await A.ring(win.locator('.tab-enter p.note').first());
  await A.caption(S.settings, { chip: chip(2) });
  await A.unring();
  await A.caption(S.addDoc, { chip: chip(2), hold: 1500 });
  await A.click(win.locator('.tab-enter .row.end .btn.primary'), { after: 700 });
  const dlg = win.locator('.dialog');
  await A.type(dlg.locator('input[type=text]').nth(0), LABDOC.name);
  await A.type(dlg.locator('input[type=text]').nth(1), LABDOC.lab);
  await A.type(dlg.locator('input[type=email]'), LABDOC.email, { delay: 55 });
  await A.caption(S.create, { chip: chip(2), hold: 1200 });
  await A.click(dlg.locator('footer .btn.primary'), { after: 1200 });
  await win.waitForSelector('.dialog .invite-text');
  const temp = (await win.locator('.dialog .temp-pw b').innerText()).trim();
  await A.ring(win.locator('.dialog .invite-text'));
  await A.caption(S.invite, { chip: chip(2), top: true });
  await A.unring();
  await A.hideCaption();
  await win.keyboard.press('Escape');
  await sleep(800);
  await A.ring(win.locator('.tab-enter table.t tbody tr').first());
  await A.caption(S.manage, { chip: chip(2) });
  await A.unring();
  await A.hideCaption();
  await rec.stop();
  await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'users' AND data->>'email' = $1 AND data->>'role' = 'LAB'", [LABDOC.email])).rowCount, 30_000);

  // ============================================================ 3. the lab uploads the results (lab extranet)
  const browser = await chromium.launch({ headless: false, args: ['--force-device-scale-factor=1.5'] });
  procs.push({ kill: () => browser.close().catch(() => {}) });
  // The lab's report as the lab would send it: a PDF with text.
  const rp = await browser.newPage();
  const ownerName = luna.owner.name;
  await rp.setContent(`<html><body style="font-family:Arial,Helvetica,sans-serif;padding:34px 40px;color:#222">
    <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #5b2d91;padding-bottom:10px">
      <div><div style="font-size:26px;font-weight:bold;color:#5b2d91">Demo Vet Lab</div><div style="font-size:12px;color:#666">Veterinary laboratory · Giza · demo report</div></div>
      <div style="font-size:12px;text-align:right">Report no. DVL-2412-0187<br>Date: ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</div></div>
    <p style="font-size:14px;margin:16px 0">Patient: Luna &nbsp; Species: Cat (Persian) &nbsp; Owner: ${ownerName}<br>Referred by: Animal Care Clinic</p>
    <h3 style="margin:18px 0 8px;font-size:16px">Kidney and liver function</h3>
    <table style="width:100%;font-size:15px;border-collapse:collapse"><tr style="background:#f2ecfa"><th align=left>Test</th><th align=left>Result</th><th align=left>Unit</th><th align=left>Reference</th></tr>
    <tr><td>Urea (BUN)</td><td>42 H</td><td>mg/dL</td><td>16 - 36</td></tr>
    <tr><td>Creatinine</td><td>2.9 H</td><td>mg/dL</td><td>0.8 - 2.4</td></tr>
    <tr><td>ALT (GPT)</td><td>58</td><td>U/L</td><td>12 - 130</td></tr>
    <tr><td>Phosphorus</td><td>8.1 H</td><td>mg/dL</td><td>3.1 - 7.5</td></tr>
    <tr><td>Potassium</td><td>4.4</td><td>mmol/L</td><td>3.5 - 5.8</td></tr></table>
    <p style="font-size:12px;color:#666;margin-top:40px">H = above the reference range. Signed: Lab doctor</p></body></html>`);
  const reportPdf = path.join(work, 'Luna-lab-report.pdf');
  await rp.pdf({ path: reportPdf, format: 'A4' });
  await rp.close();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, bypassCSP: true, timezoneId: 'Africa/Cairo' });
  await ctx.addInitScript((l) => {
    try {
      localStorage.setItem('lab-lang', l);
    } catch { /* about:blank */ }
  }, LANG);
  const lab = await ctx.newPage();
  lab.on('pageerror', (e) => console.log('lab page error:', String(e)));
  await lab.goto(`${SERVER}/lab`);
  await lab.addStyleTag({ content: FONT_CSS });
  await lab.evaluate(() => document.fonts.ready);
  const B = new Stage(lab, PURPLE);
  await B.install();
  await lab.evaluate((html) => {
    const c = document.getElementById('gv-card');
    c.innerHTML = html;
    c.classList.add('on');
  }, cardHtml.chapter(3, S.c3));
  await rec.start(B);
  await sleep(3400);
  await B.uncard();
  await B.caption(S.labLogin, { chip: chip(3), hold: 1500 });
  await B.type(lab.locator('input[type=email]'), LABDOC.email, { delay: 55 });
  await B.type(lab.locator('input[type=password]'), temp, { delay: 60 });
  await B.click(lab.locator('button[type=submit]'), { after: 1500 });
  await lab.waitForSelector('input[autocomplete=new-password]');
  await B.caption(S.labPw, { chip: chip(3), hold: 1500 });
  const pws = lab.locator('input[type=password]');
  await B.type(pws.nth(0), temp, { delay: 45 });
  await B.type(pws.nth(1), LABDOC.password, { delay: 55 });
  await B.type(pws.nth(2), LABDOC.password, { delay: 55 });
  await B.click(lab.locator('button[type=submit]'), { after: 1500 });
  const item = lab.locator('button.item', { hasText: 'Luna' }).first();
  await item.waitFor({ timeout: 15_000 });
  await B.ring(item);
  await B.caption(S.labHome, { chip: chip(3) });
  await B.unring();
  await B.ring(lab.locator('.card').first());
  await B.caption(S.labSearch, { chip: chip(3) });
  await B.unring();
  await B.click(item, { after: 1500 });
  await lab.waitForSelector('.drop');
  await B.caption(S.labPet, { chip: chip(3) });
  await B.caption(S.labChoose, { chip: chip(3), hold: 2400 });
  const chooser = lab.waitForEvent('filechooser');
  await B.click(lab.locator('.drop .btn.primary'), { after: 100 });
  await (await chooser).setFiles(reportPdf);
  await lab.waitForFunction(() => document.querySelectorAll('table.t.edit tbody tr').length >= 5, null, { timeout: 60_000 });
  await sleep(800);
  const read = await lab.$$eval('table.t.edit tbody tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('input')].map((i) => i.value)));
  console.log('read from the report:', JSON.stringify(read));
  if (!read.some((r) => r[0] === 'Creatinine' && r[1] === '2.9' && r[3] === '0.8' && r[4] === '2.4')) throw new Error('the report was not read as expected');
  await B.ring(lab.locator('table.t.edit'));
  await B.caption(S.labRead, { chip: chip(3) });
  await B.caption(S.labCheck, { chip: chip(3) });
  await B.unring();
  await B.caption(S.labSave, { chip: chip(3), hold: 1300 });
  lab.once('dialog', (d) => d.accept());
  await B.click(lab.locator('.savebar .btn.primary'), { after: 400 });
  await lab.waitForSelector('.okmsg', { timeout: 20_000 });
  await sleep(500);
  await B.ring(lab.locator('.okmsg'));
  await B.caption(S.labSent, { chip: chip(3) });
  await B.unring();
  await B.hideCaption();
  await rec.stop();
  await browser.close();

  // ============================================================ 4. the results reach the clinic
  await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'test_requests' AND id = $1 AND data->>'status' = 'DONE'", [reqId])).rowCount);
  await go('#/');
  await until(async () => (await win.locator('.bell.has-unread').count()) > 0, 40_000);
  await sleep(800);
  await A.card(cardHtml.chapter(4, S.c4), 700, { keep: true });
  await rec.start(A);
  await sleep(2900);
  await A.uncard();
  await A.caption(S.bell, { chip: chip(4), hold: 1800 });
  await A.click(win.locator('.bell').first(), { after: 900 });
  const note = win.locator('.bell-panel button.unread').first();
  await A.ring(note);
  await sleep(1600);
  await A.unring();
  await A.click(note, { after: 1500 });
  if (!(await win.evaluate(() => location.hash)).includes('tab=labs')) await go(`#/pets/${luna.id}?tab=labs`);
  await win.waitForSelector('.lab-source');
  const today = win.locator('.lab-group').first();
  await A.ring(today.locator('table'));
  await A.caption(S.table, { chip: chip(4) });
  await A.unring();
  await A.moveTo(today.locator('.lab-source .btn'));
  await A.ring(today.locator('.lab-source'));
  await A.caption(S.source, { chip: chip(4) });
  await A.unring();
  await A.click(today.locator('.linkbtn', { hasText: /^\s*Creatinine\s*$/ }), { after: 1200 });
  await A.ring(win.locator('.lab-trend'));
  await A.caption(S.trend, { chip: chip(4) });
  await A.unring();
  await A.hideCaption();
  await A.click(today.locator('.lab-print'), { after: 1500 });
  await A.caption(S.printLab, { chip: chip(4) });
  await A.hideCaption();
  await go(`#/pets/${luna.id}?tab=labs`);

  // ============================================================ 5. results entered by hand
  await A.card(cardHtml.chapter(5, S.c5), 3600);
  await A.caption(S.addResults, { chip: chip(5), hold: 1500 });
  await A.click(win.locator('.btn.primary', { hasText: L.labs.add }), { after: 900 });
  const d2 = win.locator('.dialog');
  await A.hideCaption();
  await A.type(d2.locator('input[list=lab-panels]'), ar ? 'تحليل بالعيادة' : 'In-clinic test', { delay: 60 });
  const row = (i) => d2.locator('.lab-row').nth(i);
  await A.type(row(0).locator('input').nth(0), 'BUN', { delay: 160 });
  await sleep(400);
  await A.ring(row(0));
  await A.caption(S.remembered, { chip: chip(5), top: true });
  await A.unring();
  await A.type(row(0).locator('input').nth(1), '33');
  await A.caption(S.newTest, { chip: chip(5), top: true, hold: 2000 });
  await A.type(row(1).locator('input').nth(0), 'Glucose', { delay: 70 });
  await A.type(row(1).locator('input').nth(1), '96');
  await A.type(row(1).locator('input').nth(2), 'mg/dL');
  await A.type(row(1).locator('input').nth(3), '70');
  await A.type(row(1).locator('input').nth(4), '150');
  await A.caption(S.saveManual, { chip: chip(5), top: true, hold: 1200 });
  await A.click(d2.locator('footer .btn.primary'), { after: 1500 });
  await A.hideCaption();
  const manual = win.locator('.lab-group', { hasText: ar ? 'تحليل بالعيادة' : 'In-clinic test' }).first();
  await A.ring(manual);
  await A.moveTo(manual.locator('tbody tr').first().locator('.btn.ghost'));
  await A.caption(S.correct, { chip: chip(5) });
  await A.unring();
  await A.card(cardHtml.who(), 9500, { keep: true });
  await A.card(cardHtml.end(), 3800, { keep: true });
  await rec.stop();

  const file = path.join(OUT, `lab-module-guide-${LANG}.mp4`);
  const secs = rec.encode(file);
  console.log(`wrote ${file} (${Math.round(secs)} s, ${rec.n} frames, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`);
  await pool.end();
} catch (e) {
  failed = true;
  console.error(e);
  try {
    if (rec.n) {
      if (rec.cur) await rec.stop();
      console.log('frames so far in', frameDir);
    }
  } catch { /* ignore */ }
} finally {
  for (const p of procs.reverse()) await p.kill();
  if (!failed && !process.env.KEEP_FRAMES) fs.rmSync(work, { recursive: true, force: true });
  else console.log('work files kept in', work);
  process.exit(failed ? 1 : 0);
}
