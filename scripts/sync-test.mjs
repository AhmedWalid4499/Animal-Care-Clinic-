// Cloud sync end-to-end test (docs/CLOUD-PLAN.md, Phases 1–6): a local Postgres + the clinic server +
// two desktop apps + a fake push service standing in for a phone.
// Usage: npm run build && npm run build:cloud && xvfb-run -a node scripts/sync-test.mjs [outDir]
// Needs a local Postgres you can reach with TEST_DATABASE_URL (default postgres://clinic:clinic@127.0.0.1:5432/clinic_sync_test,
// recreated by this script via `psql` as the postgres user when RESET_DB=1, the default).
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const pg = require('pg');
const initSqlJs = require('sql.js/dist/sql-asm.js');
const SQL = await initSqlJs();

const out = path.resolve(process.argv[2] || 'sync-test-out');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const DB = process.env.TEST_DATABASE_URL || 'postgres://clinic:clinic@127.0.0.1:5432/clinic_sync_test';
const PORT = 8788;
const SERVER = `http://127.0.0.1:${PORT}`;
const ADMIN = { email: 'ahmed@test.local', password: 'TestAdmin2026' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(id, criterion, pass, evidence) {
  results.push({ id, criterion, pass: !!pass, evidence });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${criterion} — ${evidence}`);
}
async function step(label, fn) {
  try {
    await fn();
  } catch (e) {
    check(label, label, false, e.message.split('\n')[0]);
    // What each laptop showed when the step failed, and the whole error (which locator, what it waited for).
    console.log(e.message.split('\n').slice(0, 6).join('\n'));
    const slug = label.replace(/[^a-z0-9]+/gi, '-');
    for (const d of [globalThis.syncTestA, globalThis.syncTestB]) await d?.win.screenshot({ path: path.join(out, `FAILED-${slug}-${d.name}.png`) }).catch(() => {});
  }
}
async function until(fn, ms = 10_000, every = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return { v, ms: Date.now() - t0 };
    if (Date.now() - t0 > ms) return { v: null, ms: Date.now() - t0 };
    await sleep(every);
  }
}

// ---------------------------------------------------------------- tables match on both sides
{
  const schema = fs.readFileSync('src/db/schema.ts', 'utf8');
  const exp = [...schema.slice(schema.indexOf('EXPORT_TABLES')).match(/\[([\s\S]*?)\]/)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const { SYNC_TABLES } = await import(path.resolve('server/tables.mjs'));
  check('tables', 'Server and devices sync the same tables', JSON.stringify(exp) === JSON.stringify(SYNC_TABLES), `${SYNC_TABLES.length} tables`);
}

// ---------------------------------------------------------------- database + server
if (process.env.RESET_DB !== '0') {
  const name = new URL(DB).pathname.slice(1);
  execFileSync('su', ['postgres', '-c', `psql -qc 'DROP DATABASE IF EXISTS ${name}' && psql -qc 'CREATE DATABASE ${name} OWNER clinic'`], { stdio: 'inherit' });
}
const pool = new pg.Pool({ connectionString: DB });
pool.on('error', () => {}); // the restore check drops the database under the pool

// A fake S3-compatible bucket (standing in for Cloudflare R2) for the nightly off-site backup; it checks signatures.
const S3rver = require('s3rver');
const S3_PORT = 8791;
const s3dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-s3-'));
const s3 = new S3rver({ port: S3_PORT, address: '127.0.0.1', directory: s3dir, silent: true, configureBuckets: [{ name: 'clinic-backups' }] });
await s3.run();
const S3_ENV = { BACKUP_S3_ENDPOINT: `http://127.0.0.1:${S3_PORT}`, BACKUP_S3_BUCKET: 'clinic-backups', BACKUP_S3_KEY_ID: 'S3RVER', BACKUP_S3_SECRET: 'S3RVER', BACKUP_S3_REGION: 'us-east-1' };
// The server's volume (FILES_DIR=/data on Railway). The restore check swaps it for an empty one (volume lost too).
let filesDirNow = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-volume-'));

// A fake push service (what Google/Apple/Mozilla run for real phones and browsers). web-push only speaks https,
// so it gets a throwaway self-signed certificate that the clinic server is told to trust.
const PUSH_PORT = 8790;
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-push-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem')], { stdio: 'ignore' });
const pushed = [];
const pushService = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, (req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    pushed.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
    res.writeHead(req.url.startsWith('/gone/') ? 410 : 201);
    res.end();
  });
});
await new Promise((r) => pushService.listen(PUSH_PORT, '127.0.0.1', r));

// A fake WhatsApp Business Cloud API (graph.facebook.com) for the automatic reminders (schema v22). Every server this
// test starts knows it; nothing is sent until an Admin switches the reminders on. Numbers ending in 9999 are refused.
const WA_PORT = 8792;
const waSent = [];
const waService = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    waSent.push({ path: req.url, auth: req.headers.authorization, body });
    const refuse = String(body.to ?? '').endsWith('9999');
    res.writeHead(refuse ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(refuse ? { error: { message: '(#131026) Message undeliverable' } } : { messages: [{ id: `wamid.${waSent.length}` }] }));
  });
});
await new Promise((r) => waService.listen(WA_PORT, '127.0.0.1', r));
Object.assign(process.env, {
  WHATSAPP_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_API_BASE: `http://127.0.0.1:${WA_PORT}/v21.0`, WHATSAPP_DISPLAY_NUMBER: '+20 122 700 7428',
});
let server = null;
function startServer(extraEnv = {}, entry = 'server/index.mjs') {
  // ICE_SERVERS=[]: the two test laptops reach each other directly, so calls need no STUN server on the internet.
  server = spawn(process.execPath, [entry], { env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, NODE_EXTRA_CA_CERTS: path.join(certDir, 'cert.pem'), FILES_DIR: filesDirNow, ICE_SERVERS: '[]', ...S3_ENV, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => fs.appendFileSync(path.join(out, 'server.log'), d));
  server.stderr.on('data', (d) => fs.appendFileSync(path.join(out, 'server.log'), d));
  return until(async () => (await fetch(`${SERVER}/health`)).ok, 15_000);
}
async function stopServer() {
  server.kill('SIGTERM');
  await new Promise((r) => server.once('exit', r));
}
await startServer();

async function api(pathname, body, token) {
  const r = await fetch(`${SERVER}${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// ---------------------------------------------------------------- devices
async function launch(name, { demo }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `clinic-sync-${name}-`));
  const app = await electron.launch({
    executablePath: require('electron'),
    // A fake microphone (a test tone) so the voice-call checks (Phase 7) work on a machine without one.
    args: ['.', '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    env: { ...process.env, SEED_DEMO: demo ? '1' : '0', CLINIC_DATA_DIR: dataDir, CLINIC_EXPORT_DIR: dataDir },
  });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1280, height: 800 });
  win.on('pageerror', (e) => check(`${name}-runtime`, `${name}: no uncaught errors`, false, String(e)));
  await win.waitForSelector('form');
  return { name, app, win, dataDir };
}
async function connect(d) {
  await d.win.locator('.server-line button.linkbtn').click();
  await d.win.locator('.server-edit input').fill(SERVER);
  await d.win.locator('.server-edit .btn.primary').click();
  await d.win.waitForSelector('.server-line b.ltr');
}
async function signIn(d, email, password, { newPassword } = {}) {
  await d.win.locator('input[type=email]').fill(email);
  await d.win.locator('input[type=password]').fill(password);
  await d.win.locator('form button.signin').click();
  // Signed in = the sidebar's foot (name, Sign out) is there, whichever screen the app returns to.
  await d.win.waitForSelector('.topbar, .password-form', { timeout: 30_000 });
  // A temporary password from the Admin: the person must choose their own first.
  if (await d.win.locator('.password-form').count()) {
    if (!newPassword) throw new Error(`${email} was asked to choose a password`);
    const [a, b] = await d.win.locator('.password-form input[type=password]').all();
    await a.fill(newPassword);
    await b.fill(newPassword);
    await d.win.locator('.password-form .btn.primary').click();
    await d.win.waitForSelector('.topbar', { timeout: 10_000 });
    return 'changed';
  }
  return 'in';
}
async function signOut(d) {
  await d.win.locator('.account-btn').click();
  await d.win.locator('.account .logout').click();
  await d.win.waitForSelector('form');
}
const go = (d, hash) => d.win.evaluate((h) => (location.hash = h), hash).then(() => sleep(250));
const ownersOn = async (d, q) => {
  await go(d, '#/owners');
  await d.win.locator('.main .searchbox input').fill(q);
  await sleep(200);
  return d.win.locator('tbody tr.link').count();
};
const serverCount = async (tbl) => Number((await pool.query('SELECT COUNT(*) n FROM rows WHERE tbl = $1 AND NOT deleted', [tbl])).rows[0].n);

const A = await launch('A', { demo: true });
const B = await launch('B', { demo: false });
globalThis.syncTestA = A;
globalThis.syncTestB = B;

await step('first device uploads the clinic', async () => {
  await connect(A);
  await signIn(A, ADMIN.email, ADMIN.password);
  await until(async () => (await A.win.locator('.sync-badge.synced').count()) > 0, 20_000);
  const owners = await serverCount('owners');
  const pets = await serverCount('pets');
  const defaultsActive = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'users' AND data->>'email' LIKE '%@clinic.local' AND (data->>'is_active')::int = 1")).rows[0].n);
  check('bootstrap', 'The first laptop (Admin) uploads its records to an empty clinic', owners === 5 && pets === 10 && defaultsActive === 0,
    `server now holds ${owners} owners, ${pets} pets; default demo logins left active on the server: ${defaultsActive}`);
  await A.win.screenshot({ path: path.join(out, 'A-dashboard-synced.png') });
});

await step('second device downloads the clinic', async () => {
  await connect(B);
  await signIn(B, ADMIN.email, ADMIN.password);
  const n = await ownersOn(B, '');
  check('join', 'A second laptop signing in gets all of the clinic’s records', n === 5, `laptop B shows ${n} owners (laptop A has 5)`);
});

await step('live: A → B', async () => {
  await go(B, '#/owners');
  await B.win.locator('.main .searchbox input').fill('Sync Owner A');
  await go(A, '#/owners/new');
  await A.win.getByLabel(/الاسم الكامل|Full name/).fill('Sync Owner A');
  await A.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000001');
  const t0 = Date.now();
  await A.win.locator('.actionbar .btn.primary').click();
  const r = await until(async () => {
    await B.win.locator('.main .searchbox input').fill('');
    await B.win.locator('.main .searchbox input').fill('Sync Owner A');
    return (await B.win.locator('tbody tr.link').count()) === 1;
  }, 10_000, 100);
  check('live-ab', 'A change on one laptop appears on the other within 2 s', r.v && Date.now() - t0 < 2000, r.v ? `new owner visible on laptop B after ${Date.now() - t0} ms` : 'not visible after 10 s');
});

await step('live: B → A', async () => {
  await go(B, '#/owners/new');
  await B.win.getByLabel(/الاسم الكامل|Full name/).fill('Sync Owner B');
  await B.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000002');
  const t0 = Date.now();
  await B.win.locator('.actionbar .btn.primary').click();
  const r = await until(async () => (await ownersOn(A, 'Sync Owner B')) === 1, 10_000, 100);
  check('live-ba', 'And back the other way', r.v && Date.now() - t0 < 3000, r.v ? `visible on laptop A after ${Date.now() - t0} ms` : 'not visible after 10 s');
});

let doctorId = null;
let deskTemp = null;
// Settings → Users: the role checkboxes (Admin, Doctor, Assistant, in that order); ticks exactly these.
const ROLE_ORDER = ['ADMIN', 'DOCTOR', 'ASSISTANT'];
async function setRoles(dlg, roles) {
  for (const [i, r] of ROLE_ORDER.entries()) await dlg.locator('.role-checks input[type=checkbox]').nth(i).setChecked(roles.includes(r));
}
const DOCTOR_PW = 'Doctor-own-2026';
let inviteText = '';
await step('admin adds users', async () => {
  for (const [name, email, role] of [['Dr. Assistant', 'doctor@test.local', 'DOCTOR'], ['Reception', 'desk@test.local', 'ASSISTANT']]) {
    await go(A, '#/settings?tab=users');
    await A.win.locator('.tab-enter .section > header .btn.primary').first().click();
    const dlg = A.win.locator('.dialog');
    await dlg.locator('input[type=text]').first().fill(name);
    await dlg.locator('input[type=email]').fill(email);
    await setRoles(dlg, [role]);
    await dlg.locator('input[name=temp-password]').fill('Welcome2026!');
    await dlg.locator('footer .btn.primary').click();
    // Then the sign-in details to send by WhatsApp or email.
    await A.win.waitForSelector('.dialog .invite-text');
    if (role === 'DOCTOR') {
      inviteText = await A.win.locator('.dialog .invite-text').innerText();
      await A.win.screenshot({ path: path.join(out, 'A-invite.png') });
    }
    await A.win.keyboard.press('Escape');
    await A.win.waitForSelector('.dialog', { state: 'detached' });
  }
  const r = await until(async () => (await pool.query("SELECT data FROM rows WHERE tbl = 'users' AND data->>'email' = 'doctor@test.local'")).rows[0], 10_000);
  doctorId = r.v?.data.id;
  check('users', 'The Admin adds a Doctor and an Assistant; both reach the server', !!r.v && (await serverCount('users')) >= 3, r.v ? `users on server: ${await serverCount('users')}` : 'doctor not on server');
});

await step('doctor signs in on the other laptop', async () => {
  await signOut(B);
  await B.win.locator('input[type=email]').fill('doctor@test.local');
  await B.win.locator('input[type=password]').fill('Welcome2026!');
  await B.win.locator('form button.signin').click();
  await B.win.waitForSelector('.password-form', { timeout: 30_000 });
  await B.win.screenshot({ path: path.join(out, 'B-choose-password.png') });
  const [a, b] = await B.win.locator('.password-form input[type=password]').all();
  await a.fill('Welcome2026!');
  await b.fill('Welcome2026!');
  await B.win.locator('.password-form .btn.primary').click();
  const sameRefused = (await B.win.locator('.password-form .err').count()) === 1;
  await a.fill(DOCTOR_PW);
  await b.fill(DOCTOR_PW);
  await B.win.locator('.password-form .btn.primary').click();
  await B.win.waitForSelector('.topbar', { timeout: 10_000 });
  const newVisit = await B.win.locator('.quick-btn', { hasText: /New visit|زيارة جديدة/ }).count();
  const settings = await B.win.locator('.nav a[href="#/settings"]').count();
  const synced = await until(async () => (await api('/api/login', { email: 'doctor@test.local', password: DOCTOR_PW, deviceId: 'test-check' })).status === 200, 10_000, 300);
  const oldFails = (await api('/api/login', { email: 'doctor@test.local', password: 'Welcome2026!', deviceId: 'test-check' })).status === 401;
  const invited = inviteText.includes('doctor@test.local') && inviteText.includes('Welcome2026!') && inviteText.includes(SERVER);
  check('doctor', 'A Doctor can sign in on another laptop, record visits, and has no Settings', newVisit === 1 && settings === 0, `New visit button: ${newVisit ? 'yes' : 'no'}; Settings in menu: ${settings ? 'yes' : 'no'}`);
  check('first-password', 'A new user gets sign-in details to send, and must choose their own password the first time', invited && sameRefused && !!synced.v && oldFails,
    `invite text has email, temporary password and server: ${invited}; keeping the temporary password refused: ${sameRefused}; new password works on the server: ${!!synced.v}, temporary one no longer: ${oldFails}`);
});

await step('admin makes someone else an admin', async () => {
  // The Admin promotes the Doctor on laptop A; on laptop B, where the Doctor is signed in, the Admin screens appear
  // without signing out, and the server lets them do Admin things. Then back to Doctor for the rest of the test.
  const setRole = async (role) => {
    await go(A, '#/settings?tab=users');
    await A.win.locator('tr.link', { hasText: 'doctor@test.local' }).click();
    await setRoles(A.win.locator('.dialog'), role === 'ADMIN' ? ['ADMIN', 'DOCTOR'] : [role]); // Admin and Doctor: two roles at once
    await A.win.locator('.dialog .btn.primary').click();
  };
  await setRole('ADMIN');
  let promoted, told = false, asAdmin = {}, bothRoles = false;
  try {
  promoted = await until(async () => (await B.win.locator('.nav a[href="#/settings"]').count()) === 1, 15_000, 300);
  bothRoles = /Admin, Doctor|مدير، طبيب/.test(await B.win.locator('.account-btn').innerText());
  told = promoted.v ? (await B.win.locator('.toasts').innerText()).includes('Admin') || (await B.win.locator('.toasts').innerText()).includes('مدير') : false;
  const at = new Date().toISOString(); // (nowIso is defined further down)
  const pid = crypto.randomUUID();
  const docToken = (await api('/api/login', { email: 'doctor@test.local', password: DOCTOR_PW, deviceId: 'test-promote' })).body.token;
  asAdmin = (await api('/api/sync/push', { changes: [{ tbl: 'price_items', id: pid, op: 'upsert', at, cols: { id: pid, name_en: 'Promotion test', name_ar: 'اختبار', category: 'OTHER', unit_price: 100, is_active: 0, created_at: at, updated_at: at } }] }, docToken)).body;
  } finally {
    await setRole('DOCTOR'); // always put the Doctor back, or later checks run with two Admins
  }
  const demoted = await until(async () => (await B.win.locator('.nav a[href="#/settings"]').count()) === 0, 15_000, 300);
  check('admin-promote', 'The Admin can make anyone an Admin: their screens and rights change at once, without signing out',
    !!promoted?.v && told && bothRoles && asAdmin.rejected?.length === 0 && !!demoted.v,
    `doctor's laptop shows Admin Settings: ${!!promoted?.v} (told: ${told}; shown as Admin and Doctor: ${bothRoles}); server accepts an Admin-only change from them: ${asAdmin.rejected?.length === 0}; back to Doctor on their laptop: ${!!demoted.v}`);
});

await step('server enforces roles', async () => {
  const desk = (await api('/api/login', { email: 'desk@test.local', password: 'Welcome2026!', deviceId: 'test-desk' })).body;
  const vacc = (await pool.query("SELECT id FROM rows WHERE tbl = 'vaccinations' LIMIT 1")).rows[0].id;
  const pet = (await pool.query("SELECT id FROM rows WHERE tbl = 'pets' LIMIT 1")).rows[0].id;
  const owner = (await pool.query("SELECT id FROM rows WHERE tbl = 'owners' LIMIT 1")).rows[0].id;
  const now = new Date().toISOString();
  const r = (await api('/api/sync/push', { changes: [
    { tbl: 'visits', id: 'hack-visit', op: 'upsert', cols: { id: 'hack-visit', pet_id: pet, visited_at: now, type: 'CHECKUP' }, at: now },
    { tbl: 'owners', id: owner, op: 'upsert', cols: { status: 'ARCHIVED' }, at: now },
    { tbl: 'users', id: 'hack-user', op: 'upsert', cols: { id: 'hack-user', email: 'x@y', role: 'ADMIN' }, at: now },
    { tbl: 'owners', id: owner, op: 'delete', cols: {}, at: now },
    { tbl: 'vaccinations', id: vacc, op: 'upsert', cols: { reminder_sent_at: now }, at: now },
  ] }, desk.token)).body;
  const reasons = r.rejected.map((x) => `${x.tbl}: ${x.reason}`);
  const reminderStored = (await pool.query("SELECT data->>'reminder_sent_at' v FROM rows WHERE tbl = 'vaccinations' AND id = $1", [vacc])).rows[0].v === now;
  check('roles-server', 'The server refuses what an Assistant may not do, and allows the WhatsApp reminder', r.rejected.length === 4 && reminderStored && r.reverts.length === 4,
    `refused: ${reasons.join('; ')} — reminder stamp accepted: ${reminderStored}`);
});

await step('invoice numbers', async () => {
  await go(A, '#/invoices/new');
  await A.win.locator('.main input[type=search]').first().fill('Sync Owner A');
  await A.win.locator('.picker button').first().click();
  await A.win.locator('select').nth(1).selectOption({ index: 1 });
  await A.win.locator('.actionbar .btn.primary').click();
  await A.win.waitForSelector('.pagehead h1');
  const r = await until(async () => /^INV-\d{4}-\d{4}$/.test((await A.win.locator('.pagehead h1').innerText()).trim()), 10_000);
  const n = (await A.win.locator('.pagehead h1').innerText()).trim();
  const dup = Number((await pool.query("SELECT COUNT(*) - COUNT(DISTINCT data->>'number') d FROM rows WHERE tbl = 'invoices'")).rows[0].d);
  check('invoice-number', 'An invoice gets its real number from the server, with no duplicates', !!r.v && dup === 0, `new invoice shows ${n}; duplicate numbers on the server: ${dup}`);
});

// ---------------------------------------------------------------- notifications (Phase 3)
const tokens = {};
const bell = async (d) => Number((await d.win.locator('.topbar .bell .count').innerText({ timeout: 300 }).catch(() => '0')) || 0);
const notesFor = async (who) => (await api('/api/notifications?limit=50', null, tokens[who])).body.items ?? [];
const nowIso = () => new Date().toISOString();
let appt = null;
let phone = null;

await step('notify: booking', async () => {
  tokens.desk = (await api('/api/login', { email: 'desk@test.local', password: 'Welcome2026!', deviceId: 'test-desk-2' })).body.token;
  tokens.doctor = (await api('/api/login', { email: 'doctor@test.local', password: DOCTOR_PW, deviceId: 'test-phone' })).body.token;
  tokens.admin = (await api('/api/login', { ...ADMIN, deviceId: 'test-admin-api' })).body.token;
  // The doctor's phone: real push keys, so the clinic server must encrypt for it.
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  phone = { ecdh, auth };
  for (const where of ['phone', 'gone']) {
    const r = await api('/api/push/subscribe', { subscription: { endpoint: `https://127.0.0.1:${PUSH_PORT}/${where}/doctor`, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') } } }, tokens.doctor);
    if (r.status !== 200) throw new Error(`push subscribe → ${r.status}`);
  }
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted ORDER BY id LIMIT 1")).rows[0];
  // Tomorrow at 08:00 (moved to 09:00 below): a fixed hour, so it never lands on the slots the offline step books at
  // 13:00 / 13:10 (it did when the test ran between 12:00 and 13:00).
  const at = new Date(Date.now() + 86400_000);
  at.setHours(8, 0, 0, 0);
  appt = { id: crypto.randomUUID(), pet_id: pet.id, owner_id: pet.data.owner_id, pet: pet.data.name, at: at.toISOString() };
  const beforeB = await bell(B);
  const beforeA = await bell(A);
  const t0 = Date.now();
  const r = (await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: appt.id, op: 'upsert', at: nowIso(), cols: {
    id: appt.id, pet_id: appt.pet_id, owner_id: appt.owner_id, scheduled_at: appt.at, duration_min: 20, type: 'VACCINATION', status: 'SCHEDULED', created_at: nowIso(), updated_at: nowIso(),
  } }] }, tokens.desk)).body;
  if (r.rejected?.length) throw new Error(`booking refused: ${JSON.stringify(r.rejected)}`);
  const onB = await until(async () => (await bell(B)) > beforeB, 10_000, 100);
  const msB = Date.now() - t0;
  const onA = await until(async () => (await bell(A)) > beforeA, 10_000, 100);
  await B.win.locator('.topbar .bell').click();
  const text = (await B.win.locator('.bell-panel li button.unread .text').first().innerText()).trim();
  await B.win.screenshot({ path: path.join(out, 'B-bell-open.png') });
  await B.win.keyboard.press('Escape');
  const own = (await notesFor('desk')).filter((n) => n.data.appointment_id === appt.id).length;
  check('notify-live', 'An assistant books an appointment: the doctor and the admin are notified at once, the assistant is not', !!onB.v && !!onA.v && msB < 3000 && text.includes(appt.pet) && text.includes('Reception') && own === 0,
    `doctor's bell after ${msB} ms: "${text}"; admin's bell: ${onA.v ? 'yes' : 'no'}; assistant notified about own booking: ${own}`);
});

await step('notify: phone push', async () => {
  const r = await until(async () => pushed.find((p) => p.path === '/phone/doctor'), 10_000, 100);
  if (!r.v) throw new Error('no push reached the fake phone');
  const ece = require('http_ece');
  const msg = JSON.parse(ece.decrypt(r.v.body, { version: 'aes128gcm', privateKey: phone.ecdh, authSecret: phone.auth.toString('base64url') }).toString('utf8'));
  const vapid = /^vapid t=.+, k=.+/.test(r.v.headers.authorization ?? '');
  const gone = await until(async () => Number((await pool.query("SELECT COUNT(*) n FROM push_subscriptions WHERE endpoint LIKE '%/gone/%'")).rows[0].n) === 0, 5_000);
  check('notify-push', 'The same booking is pushed to the doctor’s phone even with the app closed (encrypted, signed); dead phones are forgotten',
    vapid && msg.body.includes(appt.pet) && msg.url.includes(appt.id) && !!gone.v,
    `push decrypted on the "phone": ${msg.title} — "${msg.body}" → ${msg.url}; signed: ${vapid}; uninstalled phone removed: ${gone.v ? 'yes' : 'no'}`);
});

await step('notify: tray', async () => {
  // The X button keeps the app running in the tray instead of quitting.
  await B.win.evaluate(() => {
    const w = window;
    w.__os = [];
    w.Notification = class {
      constructor(title, opts) {
        this.title = title;
        this.body = opts?.body;
        w.__os.push(this);
      }
    };
  });
  await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await sleep(300);
  const hidden = await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  const later = new Date(new Date(appt.at).getTime() + 3600_000).toISOString();
  await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: appt.id, op: 'upsert', at: nowIso(), cols: { scheduled_at: later, updated_at: nowIso() }, base: { scheduled_at: appt.at } }] }, tokens.desk);
  appt.at = later;
  const os1 = await until(async () => B.win.evaluate(() => window.__os.length > 0 && { title: window.__os[0].title, body: window.__os[0].body }), 10_000, 100);
  if (!os1.v) {
    const st = await B.win.evaluate(() => ({ hidden: document.hidden, vis: document.visibilityState, focus: document.hasFocus(), os: window.__os.length }));
    await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    throw new Error(`no system notification; window state ${JSON.stringify(st)}, bell ${await bell(B)}`);
  }
  // Clicking the system notification brings the window back on that appointment.
  await B.win.evaluate(() => window.__os[0].onclick?.());
  await sleep(600);
  const shown = await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  const hash = await B.win.evaluate(() => location.hash);
  const dialog = await B.win.locator('.dialog').count();
  await B.win.screenshot({ path: path.join(out, 'B-opened-from-notification.png') });
  if (dialog) await B.win.keyboard.press('Escape');
  check('notify-tray', 'Closing the window keeps the app in the tray; a change still raises a system notification that opens the appointment',
    hidden.length === 1 && hidden[0] === false && !!os1.v && shown && hash.startsWith('#/appointments') && dialog === 1,
    `after X: ${hidden.length} window, visible=${hidden[0]}; system notification: ${os1.v ? `${os1.v.title} — "${os1.v.body}"` : 'none'}; clicked → window visible=${shown}, ${hash.split('&open')[0]}, appointment open: ${dialog === 1}`);
});

await step('notify: conflict', async () => {
  const t = Date.now();
  const edit = (who, notes, ms) => api('/api/sync/push', { changes: [{ tbl: 'appointments', id: appt.id, op: 'upsert', at: new Date(t + ms).toISOString(), cols: { notes, updated_at: new Date(t + ms).toISOString() }, base: { notes: null } }] }, tokens[who]);
  await edit('desk', 'Bring the vaccination card', 0); // the assistant edits first
  await edit('admin', 'Fasting from midnight', 2000); // the admin, from the same starting point, a moment later
  await edit('doctor', 'Weigh first', 1000); // the doctor's offline edit arrives last but was made before the admin's
  const final = (await pool.query("SELECT data->>'notes' n FROM rows WHERE tbl = 'appointments' AND id = $1", [appt.id])).rows[0].n;
  const desk = (await notesFor('desk')).find((n) => n.kind === 'conflict');
  const doc = (await notesFor('doctor')).find((n) => n.kind === 'conflict');
  check('notify-conflict', 'Two people edit the same field: the latest edit wins and the others are told whose change replaced theirs',
    final === 'Fasting from midnight' && desk?.event === 'replaced' && doc?.event === 'kept',
    `kept: "${final}"; assistant told: ${desk ? `${desk.event} by ${desk.data.by}` : 'nothing'}; doctor told: ${doc ? `${doc.event} (${doc.data.by})` : 'nothing'}`);
});

await step('notify: preferences', async () => {
  // The assistant switches payment notifications off (their own setting; the server allows only that on users).
  const deskId = (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND data->>'email' = 'desk@test.local'")).rows[0].id;
  const own = (await api('/api/sync/push', { changes: [{ tbl: 'users', id: deskId, op: 'upsert', at: nowIso(), cols: { notify_off: 'payment', updated_at: nowIso() } }] }, tokens.desk)).body;
  const sneaky = (await api('/api/sync/push', { changes: [{ tbl: 'users', id: deskId, op: 'upsert', at: nowIso(), cols: { role: 'ADMIN' } }] }, tokens.desk)).body;
  // The doctor switches visit notifications off in the bell on laptop B.
  await B.win.locator('.topbar .bell').click();
  // By its label, not its position: the list grows as kinds are added (Lost & found came first on 14 Nov).
  const visitBox = B.win.locator('.bell-panel .kinds label', { hasText: /^\s*(Visits|الزيارات)\s*$/ }).locator('input');
  await visitBox.uncheck();
  await B.win.keyboard.press('Escape');
  const docOff = await until(async () => (await pool.query("SELECT data->>'notify_off' v FROM rows WHERE tbl = 'users' AND data->>'email' = 'doctor@test.local'")).rows[0].v === 'visit', 10_000);
  // The admin takes a payment.
  const inv = (await pool.query("SELECT id FROM rows WHERE tbl = 'invoices' AND data->>'number' LIKE 'INV-%' LIMIT 1")).rows[0].id;
  const pay = crypto.randomUUID();
  await api('/api/sync/push', { changes: [{ tbl: 'payments', id: pay, op: 'upsert', at: nowIso(), cols: { id: pay, invoice_id: inv, amount: 5000, method: 'CASH', paid_at: nowIso(), created_at: nowIso(), updated_at: nowIso() } }] }, tokens.admin);
  await sleep(800);
  const deskPay = (await notesFor('desk')).filter((n) => n.kind === 'payment').length;
  const docPay = (await notesFor('doctor')).filter((n) => n.kind === 'payment').length;
  check('notify-prefs', 'Each person chooses what to be notified about; switching one off stops only that kind, and only for them',
    own.rejected.length === 0 && sneaky.rejected.length === 1 && !!docOff.v && deskPay === 0 && docPay === 1,
    `assistant turned payments off (accepted) and could not make themself Admin (${sneaky.rejected[0]?.reason}); doctor turned visits off from the bell: ${docOff.v ? 'saved' : 'not saved'}; payment notified to assistant: ${deskPay}, to doctor: ${docPay}`);
});

await step('notify: visits', async () => {
  // A pet booked for today gets its visit recorded by the doctor: the front desk is told. A walk-in pet is not announced.
  const notBookedToday = `SELECT id, data FROM rows p WHERE tbl = 'pets' AND NOT deleted AND NOT EXISTS (SELECT 1 FROM rows a WHERE a.tbl = 'appointments' AND a.data->>'pet_id' = p.id
    AND ((a.data->>'scheduled_at')::timestamptz AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date) ORDER BY id LIMIT 2`;
  const [booked, walkIn] = (await pool.query(notBookedToday)).rows;
  // Booked for right now (not a few minutes ahead, which near midnight Cairo time would already be tomorrow).
  const today = new Date().toISOString();
  const ap = crypto.randomUUID();
  await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: ap, op: 'upsert', at: nowIso(), cols: { id: ap, pet_id: booked.id, owner_id: booked.data.owner_id, scheduled_at: today, duration_min: 20, type: 'CHECKUP', status: 'SCHEDULED', created_at: nowIso(), updated_at: nowIso() } }] }, tokens.desk);
  for (const p of [booked, walkIn]) {
    const v = crypto.randomUUID();
    const r = (await api('/api/sync/push', { changes: [{ tbl: 'visits', id: v, op: 'upsert', at: nowIso(), cols: { id: v, pet_id: p.id, visited_at: nowIso(), type: 'CHECKUP', created_at: nowIso(), updated_at: nowIso() } }] }, tokens.doctor)).body;
    if (r.rejected?.length) throw new Error(`visit refused: ${JSON.stringify(r.rejected)}`);
  }
  await sleep(500);
  const desk = (await notesFor('desk')).filter((n) => n.kind === 'visit').map((n) => n.data.pet);
  check('notify-visit', 'A visit recorded for a pet booked today tells the front desk; other visits do not',
    desk.length === 1 && desk[0] === booked.data.name, `assistant notified about visits for: ${desk.join(', ') || 'none'} (booked today: ${booked.data.name}, walk-in: ${walkIn.data.name})`);
});

await step('notify: read', async () => {
  await B.win.locator('.topbar .bell').click();
  await B.win.locator('.bell-panel header .linkbtn').click();
  await B.win.keyboard.press('Escape');
  const r = await until(async () => (await api('/api/notifications', null, tokens.doctor)).body.unread === 0, 5_000);
  check('notify-read', '“Mark all read” clears the count, on every device of that person', (await bell(B)) === 0 && !!r.v, `bell count now ${await bell(B)}; server unread for the doctor: ${r.v ? 0 : 'not 0'}`);
});

// ---------------------------------------------------------------- Guest appointments + public booking link (change request, 25 Nov 2026)
const publicInfo = async () => (await api('/api/public/booking')).body;
const publicBook = (body) => api('/api/public/book', body);
const apptRow = async (id) => (await pool.query("SELECT data, deleted FROM rows WHERE tbl = 'appointments' AND id = $1", [id])).rows[0];
const cairoHm = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const freeOn = async (date) => ((await publicInfo()).days.find((d) => d.date === date)?.slots ?? []).filter((x) => x.free).map((x) => x.at);
const booking = {};

await step('booking: link on', async () => {
  const before = await publicInfo();
  const closed = (await publicBook({ name: 'Too Early', phone: '01000000003', at: new Date(Date.now() + 86_400_000).toISOString() })).status;
  await go(A, '#/settings?tab=clinic');
  await A.win.getByLabel(/استقبال طلبات الحجز|Accept booking requests/).check();
  const on = await until(async () => (await publicInfo()).enabled === true, 15_000);
  const link = await A.win.locator('input[aria-label="رابط الحجز"], input[aria-label="Booking link"]').inputValue();
  await A.win.screenshot({ path: path.join(out, 'booking-settings.png') });
  check('booking-on', 'The Admin turns the public booking page on in Settings and gets the link to share; before that it takes no requests',
    before.enabled === false && before.days.length === 0 && closed === 403 && !!on.v && link === `${SERVER}/book`,
    `while off: page closed (${before.days.length} days offered), request → ${closed}; switched on in ${on.ms} ms; link shown: ${link}`);
});

await step('booking: phone books a slot', async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 });
  await page.goto(`${SERVER}/book`);
  const day = page.locator('.day:not([disabled])').first();
  await day.click();
  booking.date = await day.getAttribute('data-d');
  const pick = page.locator('.slot:not([disabled])').nth(3);
  const slot = (await pick.innerText()).trim();
  await pick.click();
  await page.locator('#name').fill('Salma Online');
  await page.locator('#phone').fill('0101 555 7788');
  await page.locator('#petName').fill('Zizi');
  await page.locator('#species').selectOption('CAT');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.screenshot({ path: path.join(out, 'booking-page.png') });
  const t0 = Date.now();
  await page.locator('#send').click();
  await page.locator('#done').waitFor({ state: 'visible', timeout: 10_000 });
  await page.screenshot({ path: path.join(out, 'booking-sent.png') });
  await browser.close();
  const row = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'appointments' AND data->>'guest_name' = 'Salma Online' AND NOT deleted")).rows[0];
  booking.id = row?.id;
  booking.at = row?.data.scheduled_at;
  const noted = await until(async () => {
    const who = await Promise.all(['admin', 'doctor', 'desk'].map(async (w) => (await notesFor(w)).some((n) => n.event === 'requested' && n.data.appointment_id === row.id)));
    return who.every(Boolean) && who;
  }, 5_000);
  // The doctor's laptop gets it live and the dashboard's "Needs attention" says a request is waiting.
  await go(B, '#/');
  const attn = await until(async () => (await B.win.locator('.attn-requests').count()) > 0, 10_000, 200);
  await B.win.screenshot({ path: path.join(out, 'booking-dashboard.png') });
  check('booking-public', 'Someone with no account books from a phone: a guest request is stored (no owner/pet record), every staff member is notified, and laptops show it at once',
    !!row && row.data.status === 'REQUESTED' && row.data.source === 'ONLINE' && row.data.pet_id === null && cairoHm(row.data.scheduled_at) === slot && width <= 390 && !!noted.v && !!attn.v,
    `picked ${booking.date} ${slot} (Cairo) on a 390 px phone (page width ${width}); stored ${row?.data.status} ${row?.data.scheduled_at} (= ${cairoHm(row?.data.scheduled_at)} Cairo), pet_id ${row?.data.pet_id}; notified admin/doctor/assistant: ${!!noted.v}; on the doctor's dashboard ${Date.now() - t0} ms after sending: ${!!attn.v}`);
});

await step('booking: abuse brakes', async () => {
  const base = { name: 'Salma Online', phone: '01015557788' };
  const taken = await publicBook({ ...base, at: booking.at });
  const offGrid = await publicBook({ ...base, at: new Date(Date.parse(booking.at) + 7 * 60_000).toISOString() });
  const freeNow = await freeOn(booking.date);
  const second = await publicBook({ ...base, at: freeNow[freeNow.length - 1] });
  booking.second = (await pool.query("SELECT id FROM rows WHERE tbl = 'appointments' AND data->>'guest_name' = 'Salma Online' AND id <> $1 AND NOT deleted", [booking.id])).rows[0]?.id;
  const third = await publicBook({ ...base, at: freeNow[freeNow.length - 2] });
  const before = (await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'appointments'")).rows[0].n;
  const bot = await publicBook({ name: 'Bot', phone: '01000000001', at: freeNow[0], website: 'http://spam.example' });
  const after = (await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'appointments'")).rows[0].n;
  const listed = freeNow.includes(booking.at);
  check('booking-brakes', 'The booking page cannot double-book, accepts only real opening times, caps requests per phone, and quietly drops bots',
    taken.status === 409 && taken.body.error === 'taken' && offGrid.status === 400 && !listed && second.status === 200 && third.status === 429 && third.body.error === 'phone_limit' && bot.status === 200 && before === after,
    `same time again → ${taken.status} ${taken.body.error}; 7 minutes later → ${offGrid.status} ${offGrid.body.error}; requested time still offered as free: ${listed}; 2nd request same phone → ${second.status}; 3rd → ${third.status} ${third.body.error}; honeypot → ${bot.status}, rows ${before}→${after}`);
});

await step('booking: accept, arrive, decline', async () => {
  // Accept on the doctor's laptop.
  await go(B, '#/appointments?view=week');
  await B.win.locator('.section.requests li').first().waitFor({ timeout: 10_000 });
  const strip = await B.win.locator('.section.requests li').count();
  await B.win.locator('.section.requests li', { hasText: 'Zizi' }).click();
  await B.win.screenshot({ path: path.join(out, 'booking-request-dialog.png') });
  await B.win.locator('.dialog footer .btn.primary').click();
  const accepted = await until(async () => (await apptRow(booking.id)).data.status === 'SCHEDULED', 10_000);
  const told = await until(async () => (await notesFor('admin')).some((n) => n.event === 'accepted' && n.data.appointment_id === booking.id), 5_000);
  // The guest arrives: the front desk registers them in one tap (laptop B), which makes an owner and a pet.
  await go(B, `#/appointments?view=week&open=${booking.id}`);
  await B.win.locator('.dialog .note .btn.primary').click();
  const reg = await until(async () => {
    const a = await apptRow(booking.id);
    if (!a.data.pet_id) return null;
    const pet = (await pool.query("SELECT data FROM rows WHERE tbl = 'pets' AND id = $1", [a.data.pet_id])).rows[0]?.data;
    const owner = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [a.data.owner_id])).rows[0]?.data;
    return pet && owner ? { pet, owner } : null;
  }, 10_000);
  // Decline the second request on the admin's laptop: it is deleted everywhere.
  await go(A, `#/appointments?view=week&open=${booking.second}`);
  await A.win.locator('.dialog footer .btn.danger').first().click();
  await A.win.locator('.note.bad .btn.danger').click();
  const gone = await until(async () => (await apptRow(booking.second))?.deleted === true, 10_000);
  const goneOnB = await until(async () => {
    const db = new SQL.Database(fs.readFileSync(path.join(B.dataDir, 'clinic.sqlite')));
    const n = db.exec('SELECT COUNT(*) FROM appointments WHERE id = ?', [booking.second])[0].values[0][0];
    db.close();
    return n === 0;
  }, 15_000, 500);
  check('booking-flow', 'Staff accept a request, register the guest as owner + pet when they arrive, and decline (delete) another; every laptop follows',
    strip >= 2 && !!accepted.v && !!told.v && reg.v?.pet.name === 'Zizi' && reg.v?.pet.species === 'CAT' && reg.v?.owner.full_name === 'Salma Online' && !!gone.v && !!goneOnB.v,
    `requests listed: ${strip}; accepted on B → SCHEDULED: ${!!accepted.v}, admin notified: ${!!told.v}; registered → owner "${reg.v?.owner.full_name}" (${reg.v?.owner.phone}), pet "${reg.v?.pet.name}" ${reg.v?.pet.species}; declined on A → deleted on server: ${!!gone.v}, gone from laptop B: ${!!goneOnB.v}`);
});

await step('booking: guest appointments and rules', async () => {
  // A walk-in booked by phone at the desk (assistant): no owner/pet; deleting it is allowed, deleting a registered one is not.
  const g = crypto.randomUUID();
  const mk = await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: g, op: 'upsert', at: nowIso(), cols: { id: g, pet_id: null, owner_id: null, scheduled_at: new Date(Date.now() + 2 * 86_400_000).toISOString(), duration_min: 20, type: 'CHECKUP', status: 'SCHEDULED', guest_name: 'Walk-in Wael', guest_phone: '01200000001', source: 'CLINIC', created_at: nowIso(), updated_at: nowIso() } }] }, tokens.desk);
  const del = await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: g, op: 'delete', at: nowIso(), cols: {} }] }, tokens.desk);
  const delReg = await api('/api/sync/push', { changes: [{ tbl: 'appointments', id: booking.id, op: 'delete', at: nowIso(), cols: {} }] }, tokens.desk);
  const stillThere = (await apptRow(booking.id)).deleted === false;
  // Switched off: the page says "call the clinic" and takes no requests.
  const free = await freeOn(booking.date);
  await go(A, '#/settings?tab=clinic');
  await A.win.getByLabel(/استقبال طلبات الحجز|Accept booking requests/).uncheck();
  const off = await until(async () => (await publicInfo()).enabled === false, 15_000);
  const afterOff = await publicBook({ name: 'Late', phone: '01000000002', at: free[0] });
  check('booking-rules', 'A guest appointment can be deleted (no-show), a registered one cannot; switching the link off stops requests',
    !mk.body.rejected?.length && !del.body.rejected?.length && (await apptRow(g)).deleted && delReg.body.rejected?.[0]?.reason === 'records are archived, never deleted' && stillThere && !!off.v && afterOff.status === 403,
    `assistant books a guest → ${mk.body.rejected?.length ? 'refused' : 'ok'}; deletes it → ${del.body.rejected?.length ? 'refused' : 'deleted'}; deletes a registered appointment → "${delReg.body.rejected?.[0]?.reason}"; switched off → page closed: ${!!off.v}, request → ${afterOff.status}`);
});

await step('links use the clinic domain', async () => {
  // A link opened on the Railway address (same server) goes to the clinic's own domain; the apps' API there still answers.
  const RAILWAY = 'animal-care-clinic-production.up.railway.app';
  const get = (p, host) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'GET', headers: { Host: host } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location ?? '' });
    });
    r.on('error', reject);
    r.end();
  });
  const site = JSON.parse(fs.readFileSync('src/lib/clinic-info.json', 'utf8')).site;
  const book = await get('/book?lang=en', RAILWAY);
  const clinicPage = await get('/clinic', RAILWAY);
  const ownerPage = await get('/o/abc123', RAILWAY);
  const apiThere = await get('/api/public/booking', RAILWAY);
  const health = await get('/health', RAILWAY);
  const local = await get('/book', `127.0.0.1:${PORT}`);
  check('domain-links', 'Public pages opened on the Railway address go to the clinic’s domain; the apps keep working on either address',
    book.status === 302 && book.location === `${site}/book?lang=en` && clinicPage.location === `${site}/clinic` && ownerPage.location === `${site}/o/abc123` &&
      apiThere.status === 200 && health.status === 200 && local.status === 200,
    `/book on ${RAILWAY} → ${book.status} ${book.location}; /clinic → ${clinicPage.location}; owner page → ${ownerPage.location}; API there → ${apiThere.status}, /health → ${health.status}; same page on the server's own address → ${local.status}`);
});

// ---------------------------------------------------------------- Phase 5: pre-diagnosis, password reset, devices
await step('phase5: pre-diagnosis', async () => {
  // The doctor on laptop B records the intake; the admin on laptop A is the vet.
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY id LIMIT 1")).rows[0];
  const beforeA = await bell(A);
  await go(B, `#/pets/${pet.id}/intake`);
  await B.win.waitForSelector('.seg.urgency');
  await B.win.locator('.seg.urgency button').nth(2).click(); // emergency
  const form = B.win.locator('form');
  await form.locator('input[type=text]').first().fill('Vomiting since this morning');
  const [hist, notes] = await form.locator('textarea').all();
  await hist.fill('Ate something in the street yesterday');
  const [w, temp, hr, rr] = await form.locator('input[type=number]').all();
  await w.fill('12.4');
  await temp.fill('39.6');
  await hr.fill('132');
  await rr.fill('36');
  await notes.fill('Dehydrated, painful abdomen. Suspect gastroenteritis');
  await B.win.screenshot({ path: path.join(out, 'B-pre-diagnosis.png') });
  await B.win.locator('.actionbar .btn.primary').click();
  await B.win.waitForSelector('.section.queue li.link');
  // The admin (vet) is told at once, and sees the patient at the top of the queue.
  const told = await until(async () => (await bell(A)) > beforeA, 10_000, 100);
  const note = (await notesFor('admin')).find((n) => n.kind === 'queue');
  await go(A, '#/');
  const inQueue = await until(async () => (await A.win.locator('.section.queue li.urgency-EMERGENCY').count()) === 1, 10_000, 200);
  await A.win.screenshot({ path: path.join(out, 'A-queue.png') });
  // The vet takes the patient: laptop B shows "with Admin"; the vet sees the pre-diagnosis on top of the visit.
  await A.win.locator('.section.queue li.urgency-EMERGENCY').click();
  await A.win.waitForSelector('.intake-box');
  const withVet = await until(async () => (await B.win.locator('.section.queue li .badge.ok').count()) === 1, 10_000, 200);
  const shown = await A.win.locator('.intake-box input[type=text]').first().inputValue();
  const hrShown = await A.win.locator('.intake-box input[type=number]').nth(2).inputValue();
  await A.win.screenshot({ path: path.join(out, 'A-visit-with-pre-diagnosis.png'), fullPage: true });
  // The vet corrects the temperature and completes the same visit.
  await A.win.locator('.intake-box input[type=number]').nth(1).fill('39.4');
  await A.win.locator('form input[name=diagnosis]').fill('Acute gastroenteritis');
  await A.win.locator('.actionbar .btn.primary').click();
  await A.win.waitForSelector('.dialog');
  const invoiceOffered = (await A.win.locator('.dialog footer .btn.primary').count()) === 1;
  await A.win.keyboard.press('Escape');
  const row = await until(async () => {
    const d = (await pool.query("SELECT data FROM rows WHERE tbl = 'visits' AND data->>'complaint' = 'Vomiting since this morning'")).rows[0]?.data;
    return d?.stage === 'DONE' && d;
  }, 10_000);
  const v = row.v ?? {};
  const adminId = (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND data->>'email' = $1", [ADMIN.email])).rows[0].id;
  const visits = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'visits' AND data->>'pet_id' = $1 AND data->>'complaint' = 'Vomiting since this morning'", [pet.id])).rows[0].n);
  const emptied = await until(async () => (await B.win.locator('.section.queue li.link').count()) === 0, 10_000, 200);
  // Sending to the queue is not announced as a finished visit; finishing it is (to the others, for a pet booked today).
  const earlyVisitNote = (await notesFor('admin')).filter((n) => n.kind === 'visit' && n.data.visit_id === v.id).length;
  check('pre-diagnosis', 'A Doctor records the pre-diagnosis; the vet is notified, sees it in the queue and at the top of the visit, and completes it as one visit',
    !!told.v && note?.event === 'emergency' && !!inQueue.v && !!withVet.v && shown === 'Vomiting since this morning' && hrShown === '132' && invoiceOffered &&
      v.stage === 'DONE' && v.vet_id === adminId && v.intake_by === doctorId && Number(v.temperature_c) === 39.4 && v.diagnosis === 'Acute gastroenteritis' && visits === 1 && !!emptied.v && earlyVisitNote === 0,
    `vet's notification: ${note?.event ?? 'none'}; in the vet's queue as emergency: ${!!inQueue.v}; doctor's laptop shows "with the vet": ${!!withVet.v}; visit form shows complaint "${shown}", heart rate ${hrShown}; saved as one visit (${visits}), stage ${v.stage}, vet = admin: ${v.vet_id === adminId}, intake by the doctor: ${v.intake_by === doctorId}, temperature corrected to ${v.temperature_c}; invoice offered: ${invoiceOffered}; queue empty after: ${!!emptied.v}; "visit recorded" sent at intake: ${earlyVisitNote}`);
});

await step('phase5: assistant pre-diagnosis', async () => {
  // The front desk (an Assistant) registers a new patient and sends the pre-diagnosis, as the app's "New patient" does:
  // owner + pet + a visit that only waits for the vet, in one push.
  const deskId = (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND data->>'email' = 'desk@test.local'")).rows[0].id;
  const [o, p, v] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const at = nowIso();
  const push = (changes, who = 'desk') => api('/api/sync/push', { changes }, tokens[who]).then((r) => r.body);
  const sent = await push([
    { tbl: 'owners', id: o, op: 'upsert', at, cols: { id: o, full_name: 'Hoda Sami', phone: '01099887766', status: 'ACTIVE', created_at: at, updated_at: at } },
    { tbl: 'pets', id: p, op: 'upsert', at, cols: { id: p, owner_id: o, name: 'Simba', species: 'CAT', sex: 'UNKNOWN', is_neutered: 0, dob_is_estimate: 0, status: 'ACTIVE', created_at: at, updated_at: at } },
    { tbl: 'visits', id: v, op: 'upsert', at, cols: {
      id: v, pet_id: p, type: 'CHECKUP', stage: 'WAITING', vet_id: null, visited_at: at, intake_by: deskId, intake_at: at, complaint: 'Not eating for two days',
      urgency: 'SOON', heart_rate: 150, diagnosis: null, treatment_notes: null, follow_up_at: null, invoice_id: null, created_at: at, updated_at: at } },
  ]);
  // The vets are told; the assistant is not told about their own patient.
  const docNote = await until(async () => (await notesFor('doctor')).find((n) => n.kind === 'queue' && n.data.visit_id === v), 10_000);
  const adminNote = (await notesFor('admin')).find((n) => n.kind === 'queue' && n.data.visit_id === v);
  const ownNote = (await notesFor('desk')).filter((n) => n.kind === 'queue' && n.data.visit_id === v).length;
  // The doctor's laptop (B) shows the patient in the queue, sent by Reception.
  await go(B, '#/');
  const onB = await until(async () => (await B.win.locator('.section.queue li', { hasText: 'Simba' }).count()) === 1, 10_000, 200);
  const byShown = onB.v ? await B.win.locator('.section.queue li', { hasText: 'Simba' }).innerText() : '';
  await B.win.screenshot({ path: path.join(out, 'B-queue-from-assistant.png') });
  // While waiting the assistant may correct the intake, but not write a diagnosis.
  const fix = await push([{ tbl: 'visits', id: v, op: 'upsert', at: nowIso(), cols: { heart_rate: 140, intake_notes: 'Owner says vomited once', mucous_membrane: 'PALE', fleas_ticks: 'YES', bp_systolic: 150, updated_at: nowIso() } }]);
  const diag = await push([{ tbl: 'visits', id: v, op: 'upsert', at: nowIso(), cols: { diagnosis: 'Hairball', updated_at: nowIso() } }]);
  const rx = crypto.randomUUID();
  const presc = await push([{ tbl: 'prescriptions', id: rx, op: 'upsert', at: nowIso(), cols: { id: rx, visit_id: v, drug: 'Maropitant', created_at: nowIso(), updated_at: nowIso() } }]);
  // Once the doctor takes the patient, the pre-diagnosis is the doctor's.
  await push([{ tbl: 'visits', id: v, op: 'upsert', at: nowIso(), cols: { stage: 'WITH_VET', vet_id: doctorId, updated_at: nowIso() } }], 'doctor');
  const late = await push([{ tbl: 'visits', id: v, op: 'upsert', at: nowIso(), cols: { complaint: 'Changed later', updated_at: nowIso() } }]);
  const row = (await pool.query("SELECT data FROM rows WHERE tbl = 'visits' AND id = $1", [v])).rows[0]?.data ?? {};
  check('assistant-intake', 'An Assistant records the pre-diagnosis for a new patient; the doctor and the admin are notified and see it in the queue; diagnosis and prescriptions stay with the vets',
    sent.rejected.length === 0 && !!docNote.v && !!adminNote && ownNote === 0 && !!onB.v && /Reception/.test(byShown) &&
      fix.rejected.length === 0 && diag.rejected.length === 1 && presc.rejected.length === 1 && late.rejected.length === 1 &&
      row.stage === 'WITH_VET' && row.intake_by === deskId && Number(row.heart_rate) === 140 && row.mucous_membrane === 'PALE' && row.fleas_ticks === 'YES' && Number(row.bp_systolic) === 150 && row.diagnosis == null && row.complaint === 'Not eating for two days',
    `new patient + pre-diagnosis accepted: ${sent.rejected.length === 0}; doctor notified: ${docNote.v ? docNote.v.event : 'no'}, admin: ${adminNote ? adminNote.event : 'no'}, assistant about own patient: ${ownNote}; in the doctor's queue: ${!!onB.v} ("${byShown.replace(/\s+/g, ' ').trim()}"); correction while waiting accepted: ${fix.rejected.length === 0}; diagnosis refused: ${diag.rejected[0]?.reason ?? 'NO'}; prescription refused: ${presc.rejected[0]?.reason ?? 'NO'}; edit after the doctor took it refused: ${late.rejected[0]?.reason ?? 'NO'}`);
});

await step('patient alert reaches the vet', async () => {
  // The front desk flags Simba as aggressive (schema v6 columns on pets); the doctor's laptop shows it in the queue.
  const simba = (await pool.query("SELECT id FROM rows WHERE tbl = 'pets' AND data->>'name' = 'Simba' AND NOT deleted")).rows[0].id;
  const r = (await api('/api/sync/push', { changes: [{ tbl: 'pets', id: simba, op: 'upsert', at: nowIso(), cols: { alert_flags: 'AGGRESSIVE', alert_note: 'Bites when restrained', updated_at: nowIso() } }] }, tokens.desk)).body;
  await go(B, '#/');
  const row = B.win.locator('.section.queue li', { hasText: 'Simba' });
  const shown = await until(async () => (await row.locator('.alert-chip.danger').count()) >= 1 && (await row.innerText()).includes('Bites when restrained'), 10_000, 200);
  await B.win.screenshot({ path: path.join(out, 'B-queue-alert.png') });
  check('pet-alert-sync', "A patient alert set at the front desk shows in the vet's queue on another computer",
    r.rejected.length === 0 && !!shown.v,
    `alert accepted from the assistant: ${r.rejected.length === 0}; shown in the doctor's queue: ${!!shown.v}`);
});

await step('drugs and treatment templates: who may change them', async () => {
  // Schema v7 tables. The drug list decides what the dose calculator says: Admin only. Templates: vets (Admin, Doctor).
  const at = nowIso();
  const drug = (id) => ({ tbl: 'drugs', id, op: 'upsert', at, cols: { id, name: 'Test drug', dose_mg_kg: 1, concentration: 10, unit: 'ml', is_active: 1, created_at: at, updated_at: at } });
  const tpl = (id) => ({ tbl: 'treatment_templates', id, op: 'upsert', at, cols: { id, name: 'Test template', diagnosis: 'x', prescriptions: '[]', is_active: 1, created_at: at, updated_at: at } });
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const deskDrug = await push(drug(crypto.randomUUID()), 'desk');
  const deskTpl = await push(tpl(crypto.randomUUID()), 'desk');
  const docDrug = await push(drug(crypto.randomUUID()), 'doctor');
  const docTpl = await push(tpl(crypto.randomUUID()), 'doctor');
  const adminDrug = await push(drug(crypto.randomUUID()), 'admin');
  check('calc-tables-rules', 'Only the Admin edits the drug list; Admins and Doctors save treatment templates; Assistants neither',
    deskDrug.rejected.length === 1 && deskTpl.rejected.length === 1 && docDrug.rejected.length === 1 && docTpl.rejected.length === 0 && adminDrug.rejected.length === 0,
    `assistant drug: ${deskDrug.rejected[0]?.reason ?? 'ACCEPTED'}; assistant template: ${deskTpl.rejected[0]?.reason ?? 'ACCEPTED'}; doctor drug: ${docDrug.rejected[0]?.reason ?? 'ACCEPTED'}; doctor template: ${docTpl.rejected.length ? 'REFUSED' : 'accepted'}; admin drug: ${adminDrug.rejected.length ? 'REFUSED' : 'accepted'}`);
});

await step('stock moves: who may add them', async () => {
  // Schema v8. Stock is a log of moves (never edited), so two devices can't overwrite each other's counts.
  // Invoices (any role that bills) take items out; restocking and count corrections are for the Admin.
  const at = nowIso();
  const item = crypto.randomUUID();
  const move = (id, reason, extra = {}) => ({ tbl: 'stock_moves', id, op: 'upsert', at, cols: { id, price_item_id: item, qty: reason === 'RESTOCK' ? 10 : -1, reason, at, ts: Date.now(), ...extra } });
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const deskInvoice = await push(move(crypto.randomUUID(), 'INVOICE', { invoice_id: crypto.randomUUID() }), 'desk');
  const deskBare = await push(move(crypto.randomUUID(), 'INVOICE'), 'desk');
  const deskRestock = await push(move(crypto.randomUUID(), 'RESTOCK'), 'desk');
  const docAdjust = await push(move(crypto.randomUUID(), 'ADJUST'), 'doctor');
  const adminId = crypto.randomUUID();
  const adminRestock = await push(move(adminId, 'RESTOCK'), 'admin');
  const adminEdit = await push(move(adminId, 'RESTOCK', { qty: 1000 }), 'admin');
  check('stock-rules', 'Invoices take stock out from any desk; only the Admin restocks or corrects counts; a recorded move is never changed',
    deskInvoice.rejected.length === 0 && deskBare.rejected.length === 1 && deskRestock.rejected.length === 1 && docAdjust.rejected.length === 1 && adminRestock.rejected.length === 0 && adminEdit.rejected.length === 1,
    `assistant invoice move: ${deskInvoice.rejected[0]?.reason ?? 'accepted'}; assistant move without invoice: ${deskBare.rejected[0]?.reason ?? 'ACCEPTED'}; assistant restock: ${deskRestock.rejected[0]?.reason ?? 'ACCEPTED'}; doctor correction: ${docAdjust.rejected[0]?.reason ?? 'ACCEPTED'}; admin restock: ${adminRestock.rejected[0]?.reason ?? 'accepted'}; admin edits it later: ${adminEdit.rejected[0]?.reason ?? 'ACCEPTED'}`);
});

await step('lab results and consent forms: who may change them', async () => {
  // Schema v11. Lab results are clinical (vets); a signed consent form can be recorded by anyone but never changed.
  const at = nowIso();
  const pet = crypto.randomUUID();
  const lab = (id) => ({ tbl: 'lab_results', id, op: 'upsert', at, cols: { id, pet_id: pet, taken_at: at.slice(0, 10), analyte: 'Creatinine', value: 1.2, created_at: at, updated_at: at } });
  const consent = (id, procedure = 'Spay') => ({ tbl: 'consents', id, op: 'upsert', at, cols: { id, pet_id: pet, procedure, anaesthesia: 1, signer_name: 'Owner', signature: 'data:image/png;base64,AAAA', signed_at: at, created_at: at, updated_at: at } });
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const deskLab = await push(lab(crypto.randomUUID()), 'desk');
  const docLab = await push(lab(crypto.randomUUID()), 'doctor');
  const cid = crypto.randomUUID();
  const deskConsent = await push(consent(cid), 'desk');
  const adminEdit = await push(consent(cid, 'Something else'), 'admin');
  check('labs-consent-rules', 'Doctors record lab results, assistants cannot; anyone records a signed consent form, nobody changes it afterwards',
    deskLab.rejected.length === 1 && docLab.rejected.length === 0 && deskConsent.rejected.length === 0 && adminEdit.rejected.length === 1,
    `assistant lab result: ${deskLab.rejected[0]?.reason ?? 'ACCEPTED'}; doctor lab result: ${docLab.rejected.length ? 'REFUSED' : 'accepted'}; assistant consent: ${deskConsent.rejected.length ? 'REFUSED' : 'accepted'}; admin edits the signed form: ${adminEdit.rejected[0]?.reason ?? 'ACCEPTED'}`);
});

await step('in-patient board: who may change what', async () => {
  // Schema v12. Vets admit and plan treatments; an assistant only ticks a treatment as given (in their own name).
  const at = nowIso();
  const adm = crypto.randomUUID();
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const admission = { tbl: 'admissions', id: adm, op: 'upsert', at, cols: { id: adm, pet_id: crypto.randomUUID(), admitted_at: at, status: 'IN', created_at: at, updated_at: at } };
  const task = (id) => ({ tbl: 'care_tasks', id, op: 'upsert', at, cols: { id, admission_id: adm, task: 'Fluids', due_at: at, status: 'DUE', created_at: at, updated_at: at } });
  const deskAdmit = await push({ ...admission, id: crypto.randomUUID(), cols: { ...admission.cols, id: undefined } }, 'desk');
  const docAdmit = await push(admission, 'doctor');
  const tid = crypto.randomUUID();
  const deskTask = await push(task(crypto.randomUUID()), 'desk');
  await push(task(tid), 'doctor');
  const users = (await api('/api/sync/pull?since=0&limit=5000', null, tokens.admin)).body.rows.filter((r) => r.tbl === 'users');
  const deskId = users.find((u) => u.data?.email === 'desk@test.local')?.id;
  const later = new Date(Date.now() + 1000).toISOString();
  const tick = await push({ tbl: 'care_tasks', id: tid, op: 'upsert', at: later, cols: { status: 'DONE', done_at: later, done_by: deskId, updated_at: later } }, 'desk');
  const rename = await push({ tbl: 'care_tasks', id: tid, op: 'upsert', at: later, cols: { task: 'Something else', updated_at: later } }, 'desk');
  check('ward-rules', 'Doctors admit and plan treatments; an assistant can only tick a treatment as given',
    deskAdmit.rejected.length === 1 && docAdmit.rejected.length === 0 && deskTask.rejected.length === 1 && tick.rejected.length === 0 && rename.rejected.length === 1,
    `assistant admits: ${deskAdmit.rejected[0]?.reason ?? 'ACCEPTED'}; doctor admits: ${docAdmit.rejected.length ? 'REFUSED' : 'accepted'}; assistant adds a treatment: ${deskTask.rejected[0]?.reason ?? 'ACCEPTED'}; assistant ticks it given: ${tick.rejected[0]?.reason ?? 'accepted'}; assistant renames it: ${rename.rejected[0]?.reason ?? 'ACCEPTED'}`);
});

await step('expenses: admin only', async () => {
  // Schema v10. The clinic's own spending (rent, salaries…) is the Admin's, like the reports that show it.
  const at = nowIso();
  const exp = (id) => ({ tbl: 'expenses', id, op: 'upsert', at, cols: { id, spent_at: at.slice(0, 10), category: 'RENT', amount: 100000, method: 'CASH', status: 'ACTIVE', created_at: at, updated_at: at } });
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const desk = await push(exp(crypto.randomUUID()), 'desk');
  const doc = await push(exp(crypto.randomUUID()), 'doctor');
  const admin = await push(exp(crypto.randomUUID()), 'admin');
  check('expenses-rules', 'Only the Admin records the clinic\'s expenses',
    desk.rejected.length === 1 && doc.rejected.length === 1 && admin.rejected.length === 0,
    `assistant: ${desk.rejected[0]?.reason ?? 'ACCEPTED'}; doctor: ${doc.rejected[0]?.reason ?? 'ACCEPTED'}; admin: ${admin.rejected.length ? 'REFUSED' : 'accepted'}`);
});

// ---------------------------------------------------------------- schema v22: packages, suppliers, automatic WhatsApp
await step('packages and suppliers: who may change them', async () => {
  // The package list and everything about suppliers is the Admin's. Anyone sells a package and records a session used;
  // a sold package then changes only by an Admin (cancel); a used session only to VOID, by a Doctor or Admin.
  const at = nowIso();
  const push = (c, who) => api('/api/sync/push', { changes: [c] }, tokens[who]).then((r) => r.body);
  const row = (tbl, id, cols) => ({ tbl, id, op: 'upsert', at, cols: { id, created_at: at, updated_at: at, ...cols } });
  const later = () => new Date(Date.now() + 1000).toISOString();
  const deskType = await push(row('package_types', crypto.randomUUID(), { name: 'Puppy', price: 100000, items: '[]', is_active: 1 }), 'desk');
  const pkg = crypto.randomUUID();
  const deskSell = await push(row('pet_packages', pkg, { pet_id: crypto.randomUUID(), owner_id: crypto.randomUUID(), name: 'Puppy', items: '[{"key":"a","label":"Rabies","qty":3}]', price: 100000, started_at: at.slice(0, 10), status: 'ACTIVE' }), 'desk');
  const deskCancel = await push({ tbl: 'pet_packages', id: pkg, op: 'upsert', at: later(), cols: { status: 'CANCELLED', updated_at: later() } }, 'desk');
  const use = crypto.randomUUID();
  const deskUse = await push(row('package_uses', use, { pet_package_id: pkg, item_key: 'a', used_at: at, status: 'ACTIVE' }), 'desk');
  const deskUndo = await push({ tbl: 'package_uses', id: use, op: 'upsert', at: later(), cols: { status: 'VOID', updated_at: later() } }, 'desk');
  const docRekey = await push({ tbl: 'package_uses', id: use, op: 'upsert', at: later(), cols: { item_key: 'b', updated_at: later() } }, 'doctor');
  const docUndo = await push({ tbl: 'package_uses', id: use, op: 'upsert', at: later(), cols: { status: 'VOID', updated_at: later() } }, 'doctor');
  const adminCancel = await push({ tbl: 'pet_packages', id: pkg, op: 'upsert', at: later(), cols: { status: 'CANCELLED', updated_at: later() } }, 'admin');
  check('package-rules', 'Admins keep the package list; anyone sells a package and records a session; only an Admin cancels; a Doctor or Admin undoes a session',
    deskType.rejected.length === 1 && deskSell.rejected.length === 0 && deskCancel.rejected.length === 1 && deskUse.rejected.length === 0
      && deskUndo.rejected.length === 1 && docRekey.rejected.length === 1 && docUndo.rejected.length === 0 && adminCancel.rejected.length === 0,
    `assistant edits the list: ${deskType.rejected[0]?.reason ?? 'ACCEPTED'}; sells: ${deskSell.rejected.length ? 'REFUSED' : 'accepted'}; cancels: ${deskCancel.rejected[0]?.reason ?? 'ACCEPTED'}; uses a session: ${deskUse.rejected.length ? 'REFUSED' : 'accepted'}; undoes it: ${deskUndo.rejected[0]?.reason ?? 'ACCEPTED'}; doctor changes the line: ${docRekey.rejected[0]?.reason ?? 'ACCEPTED'}; doctor undoes: ${docUndo.rejected.length ? 'REFUSED' : 'accepted'}; admin cancels: ${adminCancel.rejected.length ? 'REFUSED' : 'accepted'}`);

  const sup = crypto.randomUUID();
  const docSupplier = await push(row('suppliers', crypto.randomUUID(), { name: 'Pharma', is_active: 1 }), 'doctor');
  const adminSupplier = await push(row('suppliers', sup, { name: 'Pharma', is_active: 1 }), 'admin');
  const pur = crypto.randomUUID();
  const adminPurchase = await push(row('purchases', pur, { supplier_id: sup, purchased_at: at.slice(0, 10), total: 5000, status: 'ACTIVE' }), 'admin');
  const line = crypto.randomUUID();
  await push(row('purchase_items', line, { purchase_id: pur, description: 'Gloves', qty: 1, unit_cost: 5000, line_total: 5000 }), 'admin');
  const lineDelete = await push({ tbl: 'purchase_items', id: line, op: 'delete', at: later(), cols: {} }, 'admin');
  const deskPay = await push(row('supplier_payments', crypto.randomUUID(), { supplier_id: sup, paid_at: at.slice(0, 10), amount: 5000, method: 'CASH', status: 'ACTIVE' }), 'desk');
  const purchaseDelete = await push({ tbl: 'purchases', id: pur, op: 'delete', at: later(), cols: {} }, 'admin');
  check('supplier-rules', 'Only the Admin records suppliers, purchases and payments to them; a purchase is voided, never deleted (its lines are replaced on edit)',
    docSupplier.rejected.length === 1 && adminSupplier.rejected.length === 0 && adminPurchase.rejected.length === 0 && lineDelete.rejected.length === 0 && deskPay.rejected.length === 1 && purchaseDelete.rejected.length === 1,
    `doctor adds a supplier: ${docSupplier.rejected[0]?.reason ?? 'ACCEPTED'}; admin: ${adminSupplier.rejected.length || adminPurchase.rejected.length ? 'REFUSED' : 'accepted'}; admin replaces a line: ${lineDelete.rejected.length ? 'REFUSED' : 'accepted'}; assistant pays: ${deskPay.rejected[0]?.reason ?? 'ACCEPTED'}; admin deletes a purchase: ${purchaseDelete.rejected[0]?.reason ?? 'ACCEPTED'}`);
});

await step('whatsapp: automatic reminders', async () => {
  // The clinic server sends due reminders itself through the WhatsApp Business Cloud API (here: the fake above),
  // only once switched on, once per reminder, never to an owner who opted out; devices only read the log.
  const at = nowIso();
  const cairo = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const today = cairo(new Date());
  const inDays = (n) => cairo(new Date(Date.now() + n * 86400_000));
  const push = (changes, who = 'admin') => api('/api/sync/push', { changes }, tokens[who]).then((r) => r.body);
  const row = (tbl, id, cols) => ({ tbl, id, op: 'upsert', at, cols: { id, created_at: at, updated_at: at, ...cols } });
  const ids = { owner: crypto.randomUUID(), out: crypto.randomUUID(), bad: crypto.randomUUID(), pet: crypto.randomUUID(), petOut: crypto.randomUUID(), petBad: crypto.randomUUID(), vt: crypto.randomUUID(), vx: crypto.randomUUID(), vxOld: crypto.randomUUID(), appt: crypto.randomUUID(), apptOut: crypto.randomUUID(), apptBad: crypto.randomUUID() };
  // Tomorrow 18:00 in Cairo, as a moment.
  const tomorrow18 = new Date(`${inDays(1)}T18:00:00+02:00`).toISOString();
  const pushed0 = await push([
    row('owners', ids.owner, { full_name: 'Wa Owner', phone: '01055501234', status: 'ACTIVE', code: 'AC-90001' }),
    row('owners', ids.out, { full_name: 'Opted Out', phone: '01055505678', status: 'ACTIVE', wa_opt_out: 1, code: 'AC-90002' }),
    row('owners', ids.bad, { full_name: 'Bad Number', phone: '01055509999', status: 'ACTIVE', code: 'AC-90003' }),
    row('pets', ids.pet, { owner_id: ids.owner, name: 'Wa Luna', species: 'CAT', sex: 'FEMALE', status: 'ACTIVE' }),
    row('pets', ids.petOut, { owner_id: ids.out, name: 'Quiet Max', species: 'DOG', sex: 'MALE', status: 'ACTIVE' }),
    row('pets', ids.petBad, { owner_id: ids.bad, name: 'Bad Bella', species: 'DOG', sex: 'FEMALE', status: 'ACTIVE' }),
    row('vaccine_types', ids.vt, { name: 'Rabies WA', species: 'CAT', interval_days: 365, is_active: 1 }),
    // An older dose superseded by a newer one is never reminded.
    row('vaccinations', ids.vxOld, { pet_id: ids.pet, vaccine_type_id: ids.vt, administered_at: inDays(-400), next_due_at: inDays(-35) }),
    row('vaccinations', ids.vx, { pet_id: ids.pet, vaccine_type_id: ids.vt, administered_at: inDays(-362), next_due_at: inDays(3) }),
    row('appointments', ids.appt, { pet_id: ids.pet, owner_id: ids.owner, scheduled_at: tomorrow18, duration_min: 20, type: 'CHECKUP', status: 'SCHEDULED' }),
    row('appointments', ids.apptOut, { pet_id: ids.petOut, owner_id: ids.out, scheduled_at: tomorrow18, duration_min: 20, type: 'CHECKUP', status: 'SCHEDULED' }),
    row('appointments', ids.apptBad, { pet_id: ids.petBad, owner_id: ids.bad, scheduled_at: tomorrow18, duration_min: 20, type: 'CHECKUP', status: 'SCHEDULED' }),
  ]);
  if (pushed0.rejected.length) throw new Error(`setup refused: ${JSON.stringify(pushed0.rejected)}`);
  const status = (await api('/api/whatsapp/status', null, tokens.admin)).body;
  const deskRun = await api('/api/whatsapp/run', {}, tokens.desk);
  const deskLog = await push([row('wa_messages', crypto.randomUUID(), { kind: 'VACCINE', status: 'SENT', sent_at: at })], 'admin');
  // The schedule waits for the Admin's switch; "Send due reminders now" sends what is due.
  const before = waSent.length;
  const run1 = (await api('/api/whatsapp/run', {}, tokens.admin)).body;
  const mine = waSent.slice(before);
  const to = (n) => mine.filter((m) => m.body.to === n);
  const vxMsg = to('201055501234').find((m) => m.body.template.name === 'vaccine_reminder');
  const apMsg = to('201055501234').find((m) => m.body.template.name === 'appointment_reminder');
  const params = (m) => m?.body.template.components?.[0]?.parameters.map((p) => p.text) ?? [];
  const run2 = (await api('/api/whatsapp/run', {}, tokens.admin)).body;
  const rows = (await api('/api/sync/pull?since=0&limit=20000', null, tokens.admin)).body.rows;
  const data = (tbl, id) => rows.find((r) => r.tbl === tbl && r.id === id)?.data ?? {};
  const log = rows.filter((r) => r.tbl === 'wa_messages').map((r) => r.data);
  const failed = log.find((m) => m.owner_id === ids.bad);
  const ok =
    status.configured === true && status.number === '+20 122 700 7428' && deskRun.status === 403 && deskLog.rejected.length === 1 &&
    vxMsg && apMsg && vxMsg.auth === 'Bearer test-token' && vxMsg.path === '/v21.0/1234567890/messages' &&
    params(vxMsg)[0] === 'Wa Owner' && params(vxMsg)[1] === 'Wa Luna' && params(vxMsg)[2] === 'Rabies WA' && params(apMsg).length === 5 &&
    to('201055505678').length === 0 && to('201055509999').length === 1 && to('201055501234').length === 2 &&
    !!data('vaccinations', ids.vx).reminder_sent_at && !!data('appointments', ids.appt).reminder_sent_at && !data('appointments', ids.apptBad).reminder_sent_at &&
    !data('vaccinations', ids.vxOld).reminder_sent_at && failed?.status === 'FAILED' && /undeliverable/.test(failed?.error ?? '') &&
    log.some((m) => m.ref_id === ids.vx && m.status === 'SENT' && m.wa_id) &&
    waSent.slice(before + mine.length).filter((m) => m.body.to === '201055501234').length === 0 && run2.failed >= 1;
  check('whatsapp-auto', 'The clinic server sends due vaccination and appointment reminders through WhatsApp once, skips opted-out owners, logs failures, and only Admins run it',
    ok,
    `configured: ${status.configured}; assistant runs it: ${deskRun.status}; device writes the log: ${deskLog.rejected[0]?.reason ?? 'ACCEPTED'}; first run sent ${run1.sent}, failed ${run1.failed}; to the owner: ${to('201055501234').map((m) => m.body.template.name).join(', ')}; params ${JSON.stringify(params(vxMsg))}; opted out: ${to('201055505678').length}; second run sent ${run2.sent} (none again to the owner); stamped: ${!!data('vaccinations', ids.vx).reminder_sent_at}/${!!data('appointments', ids.appt).reminder_sent_at}; failed logged: ${failed?.status} ${failed?.error ?? ''}; today ${today}`);
  // Out of the way of later steps, which pick active owners and pets: archived owners, transferred pets.
  const gone = new Date(Date.now() + 2000).toISOString();
  await push([ids.owner, ids.out, ids.bad].map((id) => ({ tbl: 'owners', id, op: 'upsert', at: gone, cols: { status: 'ARCHIVED', updated_at: gone } }))
    .concat([ids.pet, ids.petOut, ids.petBad].map((id) => ({ tbl: 'pets', id, op: 'upsert', at: gone, cols: { status: 'TRANSFERRED', updated_at: gone } }))));
});

// ---------------------------------------------------------------- Phase 6: owner page (QR) and prescription archive
await step('customer IDs', async () => {
  // Every owner has an AC-number; one made on a linked laptop gets its real number from the server (TMP-… until then).
  await go(A, '#/owners/new');
  await A.win.getByLabel(/الاسم الكامل|Full name/).fill('ID Owner Test');
  await A.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000777');
  await A.win.locator('.actionbar .btn.primary').click();
  const real = await until(async () => {
    const r = (await pool.query("SELECT id, data->>'code' code FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'ID Owner Test'")).rows[0];
    return r && /^AC-\d{5}$/.test(r.code) && r;
  }, 10_000);
  const onA = await until(async () => (await A.win.locator('.facts .owner-code').innerText().catch(() => '')) === real.v?.code, 10_000, 200);
  const onB = await until(async () => {
    await go(B, '#/owners');
    await B.win.locator('.main .searchbox input').fill(real.v?.code ?? 'x');
    await sleep(250);
    return (await B.win.locator('tbody tr.link').innerText().catch(() => '')).includes('ID Owner Test');
  }, 10_000, 300);
  const stats = (await pool.query("SELECT COUNT(*) n, COUNT(DISTINCT data->>'code') d, COUNT(*) FILTER (WHERE data->>'code' !~ '^AC-[0-9]+$' OR data->>'code' IS NULL) bad FROM rows WHERE tbl = 'owners' AND NOT deleted")).rows[0];
  const changed = await api('/api/sync/push', { changes: [{ tbl: 'owners', id: real.v?.id, op: 'upsert', cols: { code: 'AC-99999' }, at: nowIso() }] }, tokens.admin);
  check('customer-id', 'Every owner has a unique customer ID; a new one gets its number from the server, finds the owner on any laptop, and never changes',
    !!real.v && !!onA.v && !!onB.v && Number(stats.bad) === 0 && Number(stats.n) === Number(stats.d) && changed.body.rejected?.length === 1,
    `new owner on laptop A → ${real.v?.code ?? 'no ID'} from the server, shown on laptop A: ${!!onA.v}; laptop B finds it by searching the ID: ${!!onB.v}; owners on the server ${stats.n}, different IDs ${stats.d}, without an AC-number ${stats.bad}; changing it (even as Admin): ${changed.body.rejected?.[0]?.reason ?? 'ACCEPTED'}`);
});

await step('phase6: owner page', async () => {
  // Luna (demo) has lab results, which the owner page shows too; any active pet otherwise.
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY data->>'name' = 'Luna' DESC, id LIMIT 1")).rows[0];
  const ownerId = pet.data.owner_id;
  const owner = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [ownerId])).rows[0].data;
  // The doctor (laptop B) gives the owner their page from the owner screen.
  await go(B, `#/owners/${ownerId}`);
  await B.win.locator('.create-owner-page').click();
  await B.win.waitForSelector('.owner-page .qr');
  const url = await B.win.locator('.owner-page-link').getAttribute('href');
  const token = url.split('/o/')[1];
  const doctorCanReplace = await B.win.locator('.owner-page-more').count();
  await B.win.screenshot({ path: path.join(out, 'B-owner-page-qr.png'), fullPage: true });
  const onServer = await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'owners' AND id = $1 AND data->>'portal_token' = $2", [ownerId, token])).rowCount === 1, 10_000);
  const html = await fetch(url);
  const htmlText = await html.text();
  const data = await (await fetch(`${url}/data`)).json();
  const leaks = ['national_id', 'notes', 'complaint', 'treatment_notes', 'balance', 'password_hash'].filter((k) => JSON.stringify(data).includes(`"${k}"`));

  // The owner opens it on their phone (a real browser at phone size). It stays open while the clinic works.
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const phonePage = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await phonePage.goto(url);
  await phonePage.waitForSelector('.hello');
  const firstView = await phonePage.locator('main').innerText();
  await phonePage.screenshot({ path: path.join(out, 'owner-page-1-home-ar.png'), fullPage: true });
  const tab = (v) => phonePage.evaluate((x) => (location.hash = x), v).then(() => sleep(150));
  await tab('appointments');

  // The admin books the pet for the day after tomorrow on laptop A: the phone shows it without reloading.
  const day = new Date(Date.now() + 2 * 86400_000);
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await go(A, `#/appointments?view=day&date=${date}`);
  await A.win.locator('.slot.add').first().click();
  await A.win.locator('.dialog input[type=search]').fill(pet.data.name);
  await A.win.locator('.dialog .picker button').first().click();
  await A.win.locator('.dialog input[type=datetime-local]').fill(`${date}T11:40`);
  const gcal = phonePage.locator('a[href*="calendar.google.com/calendar/render?action=TEMPLATE"]');
  const apptsBefore = await gcal.count();
  await saveApptDialog(A); // 11:40 is outside the working hours (Sat–Wed 5–10 PM by default): "Save anyway"
  let t0 = Date.now();
  const apptLive = await until(async () => (await gcal.count()) === apptsBefore + 1, 10_000, 100);
  const apptMs = Date.now() - t0;
  await phonePage.screenshot({ path: path.join(out, 'owner-page-3-appointments-ar.png'), fullPage: true });
  await tab('prescriptions');

  // The doctor records a visit with a prescription on laptop B: it appears on the owner's phone by itself.
  const DRUG = `Amoxiclav 250 mg ${Date.now() % 10000}`;
  const DX = `Otitis externa ${Date.now() % 10000}`;
  const PRIVATE = `Vet-only note ${Date.now() % 10000}`;
  await go(B, `#/pets/${pet.id}/visits/new`);
  // The diagnosis goes to the owner (Dr. Waleed, 14 Nov); the treatment notes stay with the clinic.
  // Labels carry "(optional)" after the name.
  await B.win.getByLabel(/^\s*(التشخيص|Diagnosis)(\s|$)/).fill(DX);
  await B.win.getByLabel(/^\s*(ملاحظات العلاج|Treatment notes)(\s|$)/).fill(PRIVATE);
  await B.win.locator('.form-section:has(h2 .lucide-pill) > header .btn').click();
  const rxInputs = B.win.locator('.repeat.rx input');
  await rxInputs.nth(0).fill(DRUG);
  await rxInputs.nth(1).fill('1 tablet');
  await rxInputs.nth(2).fill('twice a day');
  await rxInputs.nth(3).fill('7');
  await rxInputs.nth(4).fill('With food');
  t0 = Date.now();
  await B.win.locator('.actionbar .btn.primary').click();
  await B.win.waitForSelector('.dialog');
  await B.win.keyboard.press('Escape');
  const rxLive = await until(async () => { const txt = await phonePage.locator('main').innerText(); return txt.includes(DRUG) && txt.includes(DX); }, 15_000, 100);
  const rxMs = Date.now() - t0;
  const liveDot = await phonePage.locator('.status.on').count();
  await phonePage.screenshot({ path: path.join(out, 'owner-page-4-prescriptions-ar.png'), fullPage: true });
  await tab(`pet:${pet.id}`);
  const dxOnPets = (await phonePage.locator('main').innerText()).includes(DX);
  const labsInDb = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'lab_results' AND NOT deleted AND data->>'pet_id' = $1", [String(pet.id)])).rows[0].n);
  const labsOnPage = labsInDb ? (await phonePage.locator('details.labday').count()) > 0 && /Creatinine|BUN/.test(await phonePage.locator('main').innerText()) : true;
  const privateShown = JSON.stringify(await (await fetch(`${url}/data`)).json()).includes(PRIVATE);
  await phonePage.screenshot({ path: path.join(out, 'owner-page-2-pets-ar.png'), fullPage: true });
  await tab('details');
  const idOnPage = !!owner.code && (await phonePage.locator('main').innerText()).includes(owner.code);
  await phonePage.screenshot({ path: path.join(out, 'owner-page-5-details-ar.png'), fullPage: true });
  await tab('home');
  await phonePage.screenshot({ path: path.join(out, 'owner-page-1-home-ar.png'), fullPage: true });
  await phonePage.locator('button.lang').click();
  const english = await phonePage.locator('h1.hello').innerText();
  await phonePage.screenshot({ path: path.join(out, 'owner-page-6-home-en.png'), fullPage: true });
  await phonePage.setViewportSize({ width: 1280, height: 860 });
  await phonePage.screenshot({ path: path.join(out, 'owner-page-7-home-en-laptop.png'), fullPage: true });
  const manifest = await (await fetch(`${url}/manifest.webmanifest`)).json().catch(() => ({}));

  // Calendar: the whole feed (to subscribe once) and one appointment (to add).
  const after = await (await fetch(`${url}/data`)).json();
  const appt = after.appointments.find((a) => a.pet_id === String(pet.id));
  const feed = await (await fetch(`${url}/calendar.ics`)).text();
  const one = appt ? await fetch(`${url}/a/${appt.id}.ics`) : null;
  const oneText = one ? await one.text() : '';
  const icsOk = feed.startsWith('BEGIN:VCALENDAR') && feed.includes('BEGIN:VEVENT') && feed.includes(pet.data.name) && one?.status === 200 && /DTSTART:\d{8}T\d{6}Z/.test(oneText) && feed.split('\r\n').every((l) => Buffer.byteLength(l) <= 75);

  // The prescription archive: the doctor finds it again from the owner, by searching, and reprints it.
  await go(B, `#/owners/${ownerId}`);
  const inArchive = await until(async () => (await B.win.locator('.rx-archive-section').innerText()).includes(DRUG), 5000, 200);
  await B.win.locator('.rx-search input').fill('no-such-drug-xyz');
  const noneFound = (await B.win.locator('.rx-archive-section .rx-list > li.empty').count()) === 1;
  await B.win.locator('.rx-search input').fill(DRUG.slice(0, 9).toLowerCase());
  const searched = (await B.win.locator('.rx-archive-section').innerText()).includes(DRUG);
  await B.win.screenshot({ path: path.join(out, 'B-prescription-archive.png'), fullPage: true });
  await B.win.locator('.rx-archive-section .rx-list .btn.ghost', { hasText: /طباعة|Print/ }).first().click();
  await B.win.waitForSelector('.sheet.a5');
  const sheet = await B.win.locator('.sheet.a5').innerText();
  await B.win.screenshot({ path: path.join(out, 'B-prescription-print.png'), fullPage: true });
  await go(B, `#/pets/${pet.id}?tab=prescriptions`);
  const petTab = (await B.win.locator('.rx-archive').innerText()).includes(DRUG);

  // Requests (schema v17): the doctor saves an X-ray and a lab request and uploads an X-ray image on laptop B;
  // the owner's open page shows them under Requests, and the image comes from the server.
  await tab('requests');
  t0 = Date.now();
  await go(B, `#/pets/${pet.id}/xray-request`);
  await B.win.locator('.xbox').nth(0).click();
  await B.win.locator('.xbox').nth(2).click();
  await B.win.locator('.save-request').click();
  await go(B, `#/pets/${pet.id}/lab-request`);
  await B.win.locator('.xbox', { hasText: /^CBC$/ }).click();
  await B.win.locator('.xbox', { hasText: /^Creatinine$/ }).click();
  await B.win.locator('.xray-write textarea').first().fill('Bile acids');
  await B.win.locator('.save-request').click();
  const reqLive = await until(async () => {
    const txt = await phonePage.locator('main').innerText();
    return txt.includes('CBC') && txt.includes('Bile acids') && (await phonePage.locator('.req-card').count()) >= 2;
  }, 15_000, 200);
  const reqMs = Date.now() - t0;
  const xbytes = fs.readFileSync(path.join(process.cwd(), 'public-cloud', 'icon-192.png'));
  const xfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-xray-')), 'thorax-lateral.png');
  fs.writeFileSync(xfile, xbytes);
  await B.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, xfile);
  await go(B, `#/pets/${pet.id}?tab=requests`);
  await B.win.locator('.upload-xray').click();
  const imgLive = await until(async () => (await phonePage.locator('.xray-gallery img').count()) > 0, 30_000, 300);
  const imgId = imgLive.v ? (await (await fetch(`${url}/data`)).json()).xrays?.[0]?.id : null;
  const imgSame = imgId ? Buffer.compare(Buffer.from(await (await fetch(`${url}/f/${imgId}`)).arrayBuffer()), xbytes) === 0 : false;
  const otherImg = (await fetch(`${url}/f/not-this-owners-file`)).status;
  await phonePage.screenshot({ path: path.join(out, 'owner-page-8-requests-ar.png'), fullPage: true });
  const deskReq = await api('/api/sync/push', { changes: [{ tbl: 'test_requests', id: crypto.randomUUID(), op: 'upsert', at: nowIso(), cols: { pet_id: String(pet.id), kind: 'LAB', status: 'REQUESTED', requested_at: nowIso(), items: 'haematology.cbc' } }] }, tokens.desk);
  check('requests', 'X-ray and lab requests are kept in the pet\'s history and appear, with the X-ray images, on the owner\'s page',
    !!reqLive.v && !!imgLive.v && imgSame && otherImg === 404 && deskReq.body.rejected?.length === 1,
    `X-ray + lab request saved on laptop B, on the open phone page after ${reqMs} ms: ${!!reqLive.v}; X-ray image uploaded from the Requests tab shown on the page: ${!!imgLive.v}, same bytes from the server: ${imgSame}; another file id → ${otherImg}; an Assistant's request: ${deskReq.body.rejected?.[0]?.reason ?? 'ACCEPTED'}`);

  // The documents as the clinic prints them (14 Nov 2026): each request and prescription on the owner's page opens its
  // sheet with the logo, customer ID and address, to save as a PDF; nobody else's documents.
  const dataNow = await (await fetch(`${url}/data`)).json();
  const reqHref = await phonePage.locator('.req-card .doc-link').first().getAttribute('href');
  const labReq = dataNow.requests.find((r) => r.kind === 'LAB');
  const labHtml = labReq ? await (await fetch(`${url}/doc/req/${labReq.id}?lang=en`)).text() : '';
  const rxId = dataNow.prescriptions[0]?.visit_id;
  const rxRes = rxId ? await fetch(`${url}/doc/rx/${rxId}?lang=en`) : null;
  const rxHtml = rxRes ? await rxRes.text() : '';
  const docLooks = (html) => html.includes('<img src="data:image/') && (!dataNow.owner.code || html.includes(dataNow.owner.code)) && html.includes('Montasser St');
  const ticked = (labHtml.match(/class="xbox on"/g) || []).length;
  const notTheirs = (await fetch(`${url}/doc/rx/not-this-owners-visit`)).status;
  // The saved X-ray request as a real PDF (schema v20): the doctor's laptop makes it from the sheet once the request is
  // saved; it reaches the server like any file and the owner's page offers it as a download.
  const xrReq = dataNow.requests.find((r) => r.kind === 'XRAY');
  await go(B, `#/requests/${xrReq.id}`);
  const pdfReady = await until(async () => {
    const r = (await (await fetch(`${url}/data`)).json()).requests.find((x) => x.id === xrReq.id);
    return r?.pdf ? r : null;
  }, 40_000, 500);
  const pdfRes = pdfReady.v ? await fetch(`${url}/f/${pdfReady.v.pdf}?download=1`) : null;
  const pdfBuf = pdfRes ? Buffer.from(await pdfRes.arrayBuffer()) : Buffer.alloc(0);
  const pdfOk = pdfRes?.status === 200 && pdfRes.headers.get('content-type') === 'application/pdf' && /attachment/.test(pdfRes.headers.get('content-disposition') ?? '') && pdfBuf.subarray(0, 4).toString() === '%PDF';
  const pdfPages = (pdfBuf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
  const pdfBox = pdfBuf.toString('latin1').match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
  const pdfA5 = !!pdfBox && Math.abs(Number(pdfBox[1]) - 419.5) < 3 && Math.abs(Number(pdfBox[2]) - 595.3) < 3;
  if (pdfBuf.length) fs.writeFileSync(path.join(out, 'owner-xray-request.pdf'), pdfBuf);
  const pdfButton = await until(async () => (await phonePage.locator('.req-card .pdf-link').count()) > 0, 10_000, 300);
  // The clinic's own page (14 Nov 2026), which the QR at the bottom left of every document opens.
  const clinicRes = await fetch(`${new URL(url).origin}/clinic?lang=en`);
  const clinicHtml = await clinicRes.text();
  const clinicOk = clinicRes.status === 200 && clinicHtml.includes('https://ipn.eg/S/waleedelbourgi/instapay/8yJQ5M') && clinicHtml.includes('Dr. Waleed El-Bourgi') && clinicHtml.includes('Montasser St');
  const docQr = labHtml.includes('class="sheet-qr"') && rxHtml.includes('class="sheet-qr"') && rxHtml.includes('<svg');
  const docPage = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await docPage.goto(new URL(reqHref, url).href);
  await docPage.waitForSelector('.sheet');
  await docPage.screenshot({ path: path.join(out, 'owner-page-9-request-document.png'), fullPage: true });
  await docPage.goto(`${url}/doc/rx/${rxId}`);
  await docPage.waitForSelector('.sheet');
  await docPage.screenshot({ path: path.join(out, 'owner-page-10-prescription-document.png'), fullPage: true });
  await docPage.close();
  check('owner-documents', 'On the owner\'s page each request and prescription opens the document as the clinic prints it (logo, customer ID, address), to save as a PDF; only their own',
    !!reqHref && docLooks(labHtml) && ticked >= 2 && labHtml.includes('Bile acids') && rxRes?.status === 200 && docLooks(rxHtml) && rxHtml.includes(DRUG) && notTheirs === 404
      && !!pdfReady.v && pdfOk && pdfPages === 1 && pdfA5 && !!pdfButton.v && clinicOk && docQr,
    `Document button on the request card: ${!!reqHref}; lab request sheet with logo, customer ID and address: ${docLooks(labHtml)}, ${ticked} boxes ticked, other tests shown: ${labHtml.includes('Bile acids')}; prescription sheet → ${rxRes?.status}, logo/ID/address: ${docLooks(rxHtml)}, drug shown: ${rxHtml.includes(DRUG)}; someone else's visit → ${notTheirs}; X-ray request PDF made on laptop B and on the owner's page: ${!!pdfReady.v}, downloads as a PDF: ${pdfOk} (${pdfPages} page, A5: ${pdfA5}, ${pdfBuf.length} bytes), Download PDF button: ${!!pdfButton.v}; clinic QR on the documents: ${docQr}; /clinic page (head, address, InstaPay): ${clinicOk}`);

  // Online booking (15 Nov 2026): the owner books a free time on their page; the clinic's laptops get the appointment
  // and staff are told; the same time can't be booked twice, nor a closed time, nor someone else's pet.
  await phonePage.evaluate(() => { location.hash = '#book'; });
  await phonePage.waitForSelector('.slot.free');
  const freeShown = await phonePage.locator('.slot.free').count();
  const bookedShownBefore = await phonePage.locator('.slot.booked').count();
  await phonePage.locator('.slot.free').first().click();
  await phonePage.locator('#book-note').fill('Limping since yesterday');
  await phonePage.screenshot({ path: path.join(out, 'owner-page-11-book.png'), fullPage: true });
  await phonePage.locator('.book-btn').click();
  const bookedOk = await until(async () => (await phonePage.locator('.book-msg.ok').count()) === 1, 10_000, 200);
  const online = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'appointments' AND data->>'owner_id' = $1 AND data->>'notes' LIKE '🌐%' ORDER BY seq DESC LIMIT 1", [String(ownerId)])).rows[0];
  const bookPost = (body) => fetch(`${url}/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const again = online ? (await bookPost({ pet_id: online.data.pet_id, at: online.data.scheduled_at, type: 'CHECKUP' })).status : 0;
  const closed = online ? (await bookPost({ pet_id: online.data.pet_id, at: '2026-01-01T01:00:00.000Z', type: 'CHECKUP' })).status : 0;
  const slotsNow = await (await fetch(`${url}/slots`)).json();
  const freeNext = slotsNow.days.flatMap((x) => x.slots).find((s) => s.free);
  const notMine = freeNext ? (await bookPost({ pet_id: 'not-this-owners-pet', at: freeNext.at, type: 'CHECKUP' })).status : 0;
  const nowBooked = online ? slotsNow.days.flatMap((x) => x.slots).some((s) => s.at === online.data.scheduled_at && !s.free) : false;
  // On laptop A's screen (its day view shows the notes); the file on disk can lag while the window is in the background.
  let onLaptop = { v: null };
  if (online) {
    const day = await A.win.evaluate((at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, online.data.scheduled_at);
    await go(A, `#/appointments?view=day&date=${day}`);
    onLaptop = await until(async () => (await A.win.locator('main').innerText().catch(() => '')).includes('Limping since yesterday'), 15_000, 300);
  }
  const told = online ? Number((await pool.query("SELECT COUNT(*) n FROM notifications WHERE event = 'online' AND data->>'appointment_id' = $1", [online.id])).rows[0].n) : 0;
  await phonePage.screenshot({ path: path.join(out, 'owner-page-12-booked.png'), fullPage: true });
  await phonePage.evaluate(() => { location.hash = '#home'; });
  check('owner-booking', 'An owner books a free time on their page (Sat–Wed 5–10 PM, free / booked only); the clinic gets the appointment and is told; no double, closed-time or someone-else\'s-pet bookings',
    freeShown > 0 && !!bookedOk.v && !!online && online.data.notes.includes('Limping') && again === 409 && closed === 400 && notMine === 400 && nowBooked && !!onLaptop.v && told > 0,
    `free times shown: ${freeShown}, booked shown: ${bookedShownBefore}; booked from the page: ${!!bookedOk.v} (${online?.data.scheduled_at ?? 'none'}, note kept: ${online?.data.notes.includes('Limping')}); same time again → ${again}; closed time → ${closed}; another owner's pet → ${notMine}; now shown as booked: ${nowBooked}; on laptop A: ${!!onLaptop.v}; staff notified: ${told}`);

  // A row numbered first but committed last (a slow booking while a laptop pushes) must still reach devices: a pull
  // waits for writes in progress (numberingLock / pullLock in server/db.mjs). Checked on a throwaway clinic.
  {
    const { numberingLock } = await import('../server/db.mjs');
    const { pullSince } = await import('../server/sync.mjs');
    const gapClinic = crypto.randomUUID();
    await pool.query("INSERT INTO clinics (id, name) VALUES ($1, 'pull order check')", [gapClinic]);
    const numbered = (c, id) => c.query("INSERT INTO rows (clinic_id, tbl, id, data, versions, deleted, seq) VALUES ($1, 'appointments', $2, '{}', '{}', false, nextval('change_seq'))", [gapClinic, id]);
    const slow = await pool.connect();
    await slow.query('BEGIN');
    await numberingLock(slow, gapClinic);
    await numbered(slow, 'numbered-first');
    const fast = await pool.connect();
    await fast.query('BEGIN');
    await numberingLock(fast, gapClinic);
    await numbered(fast, 'numbered-second');
    await fast.query('COMMIT');
    fast.release();
    let pulled = null;
    const pulling = pullSince(pool, gapClinic, 0).then((r) => (pulled = r));
    await new Promise((r) => setTimeout(r, 400));
    const waited = pulled === null;
    await slow.query('COMMIT');
    slow.release();
    await pulling;
    const ids = pulled.rows.map((r) => r.id).join(',');
    await pool.query('DELETE FROM rows WHERE clinic_id = $1', [gapClinic]);
    await pool.query('DELETE FROM clinics WHERE id = $1', [gapClinic]);
    check('pull-order', 'A change committed after a later-numbered one is still pulled (no device skips it)', waited && ids === 'numbered-first,numbered-second',
      `pull waited for the open write: ${waited}; pulled: ${ids}`);
  }

  // Only an Admin may replace a printed code; the server refuses it from a Doctor.
  const refused = await api('/api/sync/push', { changes: [{ tbl: 'owners', id: ownerId, op: 'upsert', cols: { portal_token: 'x'.repeat(22) }, at: nowIso() }] }, tokens.doctor);
  // The admin replaces the code (a lost card): the old link stops at once, and the open page says so.
  await go(A, `#/owners/${ownerId}`);
  await A.win.locator('.owner-page-more').click();
  await A.win.locator('.owner-page [role=menuitem]').first().click();
  await A.win.locator('.dialog .btn.danger').click();
  const replaced = await until(async () => {
    const r = (await pool.query("SELECT data->>'portal_token' t FROM rows WHERE tbl = 'owners' AND id = $1", [ownerId])).rows[0];
    return r.t && r.t !== token && r.t;
  }, 10_000);
  const oldGone = await until(async () => (await fetch(`${url}/data`)).status === 404, 10_000);
  const pageGone = await until(async () => (await phonePage.locator('.gone').count()) === 1, 10_000, 200);
  const newWorks = replaced.v ? (await fetch(`${SERVER}/o/${replaced.v}/data`)).status : 0;
  const wrong = (await fetch(`${SERVER}/o/AAAAAAAAAAAAAAAAAAAAAA/data`)).status;
  await browser.close();

  check('owner-page', 'An owner gets a QR code to a private page with their details, pets, upcoming appointments and prescriptions',
    !!onServer.v && html.status === 200 && /no-store/.test(html.headers.get('cache-control')) && html.headers.get('referrer-policy') === 'no-referrer' && /script-src 'nonce-/.test(html.headers.get('content-security-policy') ?? '') &&
      htmlText.includes('<html') && data.owner?.full_name === owner.full_name && data.pets?.some((p) => p.name === pet.data.name) && leaks.length === 0 && firstView.includes(pet.data.name) && doctorCanReplace === 0,
    `QR made on the doctor's laptop, on the server: ${!!onServer.v}; page ${html.status} (no-store, no-referrer, CSP with nonce); shows ${data.pets?.length} pet(s) of ${data.owner?.full_name}; staff-only fields in the data: ${leaks.join(', ') || 'none'}; replace button for a Doctor: ${doctorCanReplace ? 'shown' : 'hidden'}`);
  check('owner-page-live', 'The owner page updates by itself: a booking and a prescription appear on the open phone page within seconds',
    !!apptLive.v && !!rxLive.v && dxOnPets && !privateShown && labsOnPage && labsInDb > 0 && idOnPage && liveDot === 1 && apptMs < 5000 && rxMs < 8000 && /^Good (morning|afternoon|evening)/.test(english) && manifest.start_url === `/o/${token}`,
    `booking on laptop A visible on the phone after ${apptMs} ms (${apptsBefore} → ${apptsBefore + 1} appointments); prescription and its diagnosis saved on laptop B visible after ${rxMs} ms (no reload); diagnosis in the pet's visit history: ${dxOnPets}; lab results (${labsInDb} in the clinic) on the pet: ${labsOnPage}; customer ID ${owner.code} on the page: ${idOnPage}; treatment notes sent to the owner: ${privateShown}; live indicator: ${liveDot ? 'on' : 'off'}; English switch: "${english}"; add to home screen opens /o/…: ${manifest.start_url === `/o/${token}`}`);
  check('owner-page-calendar', 'Appointments can be added to the phone’s calendar: one at a time, or a feed that keeps itself up to date',
    icsOk, `feed ${feed.split('BEGIN:VEVENT').length - 1} event(s), lines ≤ 75 bytes; one appointment .ics → ${one?.status}; Google Calendar link on the page: ${!!apptLive.v}`);
  check('rx-archive', 'Every prescription of an owner is in one archive: searchable, per pet, and reprintable',
    !!inArchive.v && noneFound && searched && sheet.includes(DRUG) && sheet.includes(pet.data.name) && petTab,
    `on the owner screen: ${!!inArchive.v}; search with no match shows none: ${noneFound}; search "${DRUG.slice(0, 9).toLowerCase()}" finds it: ${searched}; A5 prescription shows the drug and ${pet.data.name}: ${sheet.includes(DRUG)}; pet's Prescriptions tab: ${petTab}`);
  check('owner-page-replace', 'A lost card: only the Admin can replace the code; the old link stops at once and the open page says so',
    refused.body.rejected?.length === 1 && !!replaced.v && !!oldGone.v && !!pageGone.v && newWorks === 200 && wrong === 404,
    `Doctor's replace refused by the server: ${refused.body.rejected?.[0]?.reason ?? 'no'}; old link → 404: ${!!oldGone.v}; the open phone page shows "not active": ${!!pageGone.v}; new link → ${newWorks}; made-up link → ${wrong}`);
});

// ---------------------------------------------------------------- collar tags and lost & found (schema v18)
await step('collar tag: lost & found', async () => {
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY data->>'name' = 'Luna' DESC, id LIMIT 1")).rows[0];
  const owner = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [pet.data.owner_id])).rows[0].data;
  // The doctor gives the pet a collar tag on laptop B.
  await go(B, `#/pets/${pet.id}/tag`);
  await B.win.locator('.create-tag').click();
  await B.win.waitForSelector('.tag-sheet .qr');
  const tagUrl = await B.win.locator('.tag-link').getAttribute('href');
  await B.win.screenshot({ path: path.join(out, 'B-collar-tag.png'), fullPage: true });
  const onServer = await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'pets' AND id = $1 AND data->>'tag_token' = $2", [pet.id, tagUrl.split('/t/')[1]])).rowCount === 1, 10_000);
  // Someone finds the pet and scans the collar with their phone (location allowed).
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const finder = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, geolocation: { latitude: 30.0444, longitude: 31.2357, accuracy: 25 }, permissions: ['geolocation'] });
  const fp = await finder.newPage();
  await fp.goto(tagUrl);
  await fp.waitForSelector('.hero h1');
  const seen = await fp.locator('main').innerText();
  const shows = seen.includes(pet.data.name) && (!owner.phone || seen.includes(owner.phone));
  const hides = !(owner.address && seen.includes(owner.address)) && !(owner.email && seen.includes(owner.email));
  await fp.screenshot({ path: path.join(out, 'tag-page-finder.png'), fullPage: true });
  const bellBefore = await bell(A);
  await fp.locator('.btn.alert').first().click();
  await fp.locator('.send-alert').click();
  const sent = await until(async () => (await fp.locator('.card.done').count()) === 1, 15_000, 200);
  await fp.screenshot({ path: path.join(out, 'tag-page-sent.png'), fullPage: true });
  const report = await until(async () => (await pool.query("SELECT id, data FROM rows WHERE tbl = 'found_reports' AND data->>'pet_id' = $1 ORDER BY seq DESC LIMIT 1", [String(pet.id)])).rows[0], 10_000);
  // Everyone at the clinic: the bell, and Lost & found on the laptops.
  const told = await until(async () => (await bell(A)) > bellBefore, 10_000, 200);
  await go(A, '#/lost-found');
  const listed = await until(async () => (await A.win.locator('.found-item.new', { hasText: pet.data.name }).count()) === 1, 10_000, 200);
  const mapBtn = await A.win.locator('.found-item.new .open-map').count();
  await A.win.screenshot({ path: path.join(out, 'A-lost-found.png'), fullPage: true });
  // The owner's own page shows it, and the pet's profile opens there.
  const ownerToken = (await pool.query("SELECT data->>'portal_token' t FROM rows WHERE tbl = 'owners' AND id = $1", [pet.data.owner_id])).rows[0].t;
  let ownerSees = false;
  let profile = false;
  if (ownerToken) {
    const op = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await op.goto(`${SERVER}/o/${ownerToken}`);
    ownerSees = !!(await until(async () => (await op.locator('.found-alert').count()) > 0, 10_000, 200)).v;
    await op.screenshot({ path: path.join(out, 'owner-page-found-alert.png'), fullPage: true });
    await op.evaluate((id) => (location.hash = 'pet:' + id), String(pet.id));
    profile = !!(await until(async () => (await op.locator('.profile-head').innerText().catch(() => '')).includes(pet.data.name), 5000, 200)).v;
    await op.screenshot({ path: path.join(out, 'owner-page-pet-profile.png'), fullPage: true });
    await op.close();
  }
  // Rules: reports come only from the tag page; staff may only mark them handled.
  const deskNew = await api('/api/sync/push', { changes: [{ tbl: 'found_reports', id: crypto.randomUUID(), op: 'upsert', at: nowIso(), cols: { pet_id: String(pet.id), reported_at: nowIso(), status: 'NEW' } }] }, tokens.desk);
  const moved = await api('/api/sync/push', { changes: [{ tbl: 'found_reports', id: report.v?.id, op: 'upsert', at: nowIso(), cols: { lat: 1 } }] }, tokens.admin);
  await A.win.locator('.found-item.new .mark-handled').first().click();
  const handled = await until(async () => (await pool.query("SELECT data->>'status' s FROM rows WHERE tbl = 'found_reports' AND id = $1", [report.v?.id])).rows[0]?.s === 'HANDLED', 10_000);
  const cleared = ownerToken ? await until(async () => ((await (await fetch(`${SERVER}/o/${ownerToken}/data`)).json()).found ?? []).length === 0, 10_000) : { v: true };
  await browser.close();
  const r = report.v?.data ?? {};
  check('lost-found', 'A collar tag shows the pet and how to reach the owner; Alert tells everyone at the clinic and the owner, with the location, and lands in Lost & found',
    !!onServer.v && shows && hides && !!sent.v && Math.abs(Number(r.lat) - 30.0444) < 0.001 && !!told.v && !!listed.v && mapBtn === 1 && (!ownerToken || ownerSees) && (!ownerToken || profile) &&
      deskNew.body.rejected?.length === 1 && moved.body.rejected?.length === 1 && !!handled.v && !!cleared.v,
    `tag made on laptop B: ${!!onServer.v}; finder sees the pet and the owner's phone: ${shows}, not the address or email: ${hides}; alert sent: ${!!sent.v} with location ${r.lat}, ${r.lng}; laptop A's bell: ${!!told.v}; in Lost & found with a map button: ${!!listed.v && mapBtn === 1}; owner's page shows the alert: ${ownerToken ? ownerSees : 'no owner page'}; pet profile on the owner page: ${profile}; a device inventing a report: ${deskNew.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; changing a report's location: ${moved.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; marked handled: ${!!handled.v}, gone from the owner's page: ${!!cleared.v}`);
});

await step('phase5: password reset', async () => {
  await go(A, '#/settings?tab=users');
  await A.win.locator('tr.link', { hasText: 'desk@test.local' }).click();
  await A.win.locator('.dialog .span2 .btn').click(); // Reset password
  await A.win.locator('.dialog .btn.danger').click(); // confirm
  await A.win.waitForSelector('.dialog .temp-pw b');
  const temp = (await A.win.locator('.dialog .temp-pw b').innerText()).trim();
  deskTemp = temp;
  await A.win.keyboard.press('Escape');
  const oldSession = await until(async () => (await api('/api/notifications', null, tokens.desk)).status === 401, 10_000, 300);
  const oldPw = (await api('/api/login', { email: 'desk@test.local', password: 'Welcome2026!', deviceId: 'test-desk-3' })).status;
  const fresh = await api('/api/login', { email: 'desk@test.local', password: temp, deviceId: 'test-desk-3' });
  tokens.desk = fresh.body.token;
  check('password-reset', 'The Admin resets a password: the old one stops working, the person is signed out everywhere and must choose a new one',
    /^[a-z2-9]{4}-[a-z2-9]{4}$/.test(temp) && !!oldSession.v && oldPw === 401 && fresh.status === 200 && Number(fresh.body.user?.must_change_password) === 1,
    `temporary password ${temp}; old session signed out: ${!!oldSession.v}; old password → ${oldPw}; temporary password → ${fresh.status}, must choose a new one: ${fresh.body.user?.must_change_password}`);
});

await step('phase5: ten devices', async () => {
  // Ten more devices (say the doctor's phone, tablets…) each add a record at the same moment; all see all ten.
  const devs = await Promise.all(Array.from({ length: 10 }, (_, i) => api('/api/login', { email: 'doctor@test.local', password: DOCTOR_PW, deviceId: `load-${i}`, deviceName: `Tablet ${i + 1}` })));
  const t0 = Date.now();
  await Promise.all(devs.map((d, i) => {
    const id = crypto.randomUUID();
    return api('/api/sync/push', { changes: [{ tbl: 'owners', id, op: 'upsert', at: nowIso(), cols: { id, full_name: `Load Owner ${i + 1}`, phone: `0109100000${i}`, status: 'ACTIVE', created_at: nowIso(), updated_at: nowIso() } }] }, d.body.token);
  }));
  const pulls = await Promise.all(devs.map(async (d) => {
    const r = (await api('/api/sync/pull?since=0&limit=2000', null, d.body.token)).body;
    return (r.rows ?? []).filter((x) => x.tbl === 'owners' && /^Load Owner /.test(x.data?.full_name ?? '')).length;
  }));
  const ms = Date.now() - t0;
  const onA = await until(async () => (await ownersOn(A, 'Load Owner')) === 10, 15_000, 300);
  const list = (await api('/api/devices', null, tokens.admin)).body.devices ?? [];
  check('devices-10', 'Ten more devices sync the same records at once, and all appear in Settings → Devices',
    pulls.every((n) => n === 10) && !!onA.v && list.filter((d) => /^Tablet /.test(d.device_name ?? '')).length === 10,
    `each of the 10 devices sees ${pulls.join('/')} of the 10 new owners (${ms} ms for all pushes and pulls); laptop A shows them: ${!!onA.v}; devices listed: ${list.length}`);
});

await step('phase5: sign out a device', async () => {
  // The admin signs out laptop B (say it was lost) from Settings → Devices on laptop A.
  await go(A, '#/settings?tab=devices');
  const rowB = A.win.locator('table.devices tr', { hasText: 'Dr. Assistant' }).filter({ has: A.win.locator('.badge.ok') });
  await rowB.first().waitFor({ timeout: 20_000 });
  await A.win.screenshot({ path: path.join(out, 'A-devices.png') });
  await rowB.first().locator('.btn.danger').click();
  await A.win.locator('.dialog .btn.danger').click();
  const t0 = Date.now();
  const out1 = await until(async () => (await B.win.locator('form button.signin').count()) === 1, 10_000, 100);
  const msg = out1.v ? (await B.win.locator('.login-msg').innerText()).trim() : '';
  await B.win.screenshot({ path: path.join(out, 'B-signed-out-by-admin.png') });
  const ms = Date.now() - t0;
  const again = await signIn(B, 'doctor@test.local', DOCTOR_PW);
  check('device-revoke', 'The Admin signs out a lost laptop: it goes back to the sign-in screen at once and needs the password again',
    !!out1.v && msg.length > 0 && again === 'in',
    `laptop B back at sign-in after ${ms} ms with "${msg}"; signed in again with the password: ${again === 'in'}`);
});

// ---------------------------------------------------------------- Phase 7: chat, people cards, voice calls
// Laptop A: the Admin. Laptop B: the Doctor ("Dr. Assistant"). Reception has no app open (phone only).
const userId = async (email) => (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND lower(data->>'email') = lower($1)", [email])).rows[0]?.id;
const chatCount = async () => Number((await pool.query('SELECT COUNT(*) n FROM chat_messages')).rows[0].n);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
let dmId = null;
let chatMessagesBeforeBackup = 0;

await step('phase7: profile card', async () => {
  const adminId = await userId(ADMIN.email);
  await go(A, '#/people');
  await A.win.locator('.pagehead .btn', { hasText: /بطاقتي|My card/ }).click();
  const dlg = A.win.locator('.dialog');
  await dlg.locator('input[type=text]').first().fill('Veterinarian');
  await dlg.locator('input[name=status-note]').fill('Back at 3 pm');
  await dlg.locator('footer .btn.primary').click();
  await go(B, '#/people');
  const tile = B.win.locator(`.person-tile[data-user="${adminId}"]`);
  const r = await until(async () => /Veterinarian/.test(await tile.innerText()) && /Back at 3 pm/.test(await tile.innerText()), 10_000, 200);
  const dot = await until(async () => (await tile.locator('.pdot.st-available').count()) === 1, 10_000, 200);
  await B.win.screenshot({ path: path.join(out, 'B-people.png') });
  // Someone else's card is not theirs to change: the server refuses it.
  const hack = (await api('/api/sync/push', { changes: [{ tbl: 'users', id: adminId, op: 'upsert', at: nowIso(), cols: { job_title: 'Intern', updated_at: nowIso() } }] }, tokens.doctor)).body;
  check('people-card', 'People have their own card (photo, job title, status message, live status); it reaches the other laptops, and only its owner (or the Admin) can change it',
    !!r.v && !!dot.v && hack.rejected?.length === 1,
    `Admin's card on laptop B after ${r.ms} ms: "${(await tile.innerText()).replace(/\s+/g, ' ').trim()}", shown as Available: ${!!dot.v}; the Doctor changing the Admin's card → ${hack.rejected?.[0]?.reason ?? 'accepted'}`);
});

await step('phase7: chat message, seen, typing', async () => {
  const doctorUid = await userId('doctor@test.local');
  await go(B, '#/chat');
  await go(A, '#/people');
  await A.win.locator(`.person-tile[data-user="${doctorUid}"] .pt-actions .btn`).first().click(); // Chat
  await A.win.waitForSelector('.composer textarea');
  dmId = await A.win.evaluate(() => location.hash.split('/').pop());
  await A.win.locator('.composer textarea').fill('Hello from laptop A');
  const t0 = Date.now();
  await A.win.keyboard.press('Enter');
  const onB = await until(async () => /Hello from laptop A/.test(await B.win.locator('.chat-item.unread').first().innerText({ timeout: 200 })), 10_000, 50);
  const badge = Number((await B.win.locator('.nav a[href="#/chat"] .nav-count').innerText({ timeout: 500 }).catch(() => '0')) || 0);
  const sentTick = await A.win.locator('.msg.mine .rcpt').last().getAttribute('class');
  await B.win.locator('.chat-item.unread').first().click();
  await B.win.waitForSelector('.msg.theirs .msg-text');
  const t1 = Date.now();
  const seen = await until(async () => (await A.win.locator('.msg.mine .rcpt.seen').count()) > 0, 10_000, 50);
  const seenText = (await A.win.locator('.msg-seen').last().innerText()).trim();
  const time = (await B.win.locator('.msg.theirs .msg-head time').first().innerText()).trim();
  // B starts typing: A sees it; then B's reply arrives while A has the chat open.
  await B.win.locator('.composer textarea').pressSequentially('Hi', { delay: 30 });
  const typingSeen = await until(async () => (await A.win.locator('.typing-line').innerText()).trim().length > 0, 5000, 50);
  await B.win.locator('.composer textarea').pressSequentially(' A, got it', { delay: 10 });
  const t2 = Date.now();
  await B.win.keyboard.press('Enter');
  const reply = await until(async () => (await A.win.locator('.msg.theirs .msg-text', { hasText: 'Hi A, got it' }).count()) === 1, 10_000, 30);
  const replyMs = Date.now() - t2;
  await A.win.screenshot({ path: path.join(out, 'A-chat.png') });
  check('chat-live', 'A chat message reaches the other laptop at once, with an unread count and a timestamp',
    !!onB.v && onB.ms < 1500 && badge >= 1 && /\d/.test(time) && !!reply.v && replyMs < 1500,
    `A → B in ${onB.ms} ms (unread badge on B: ${badge}, time shown: ${time}); B's reply on A's open chat in ${replyMs} ms`);
  check('chat-seen', 'Seen stamps: the sender sees "Sent", then "Seen" when the other person opens the chat; typing shows live',
    /rcpt/.test(sentTick ?? '') && !!seen.v && seen.ms < 2000 && !!typingSeen.v,
    `before B opened it: ${/seen/.test(sentTick ?? '') ? 'already seen (wrong)' : 'Sent ✓'}; "${seenText}" on A ${seen.ms} ms after B's chat was open (${Date.now() - t1} ms incl. the checks below); "is typing…" on A: ${!!typingSeen.v} (${typingSeen.ms} ms)`);
});

await step('phase7: photo and file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-chat-'));
  const photo = path.join(dir, 'luna-wound.png');
  fs.copyFileSync('build/icon.png', photo);
  const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(200 * 1024)]);
  const pdf = path.join(dir, 'lab-result.pdf');
  fs.writeFileSync(pdf, pdfBytes);
  for (const file of [photo, pdf]) {
    await B.app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
    }, file);
    await B.win.locator('.composer .attach').click();
    await sleep(300);
  }
  const img = await until(async () => A.win.locator('.msg.theirs .chat-img img').last().evaluate((el) => el.complete && el.naturalWidth > 0), 15_000, 200);
  const chip = await until(async () => (await A.win.locator('.msg.theirs .file-chip', { hasText: 'lab-result.pdf' }).count()) === 1, 15_000, 200);
  await A.app.evaluate(({ shell }) => {
    globalThis.__opened = null;
    shell.openPath = async (p) => {
      globalThis.__opened = p;
      return '';
    };
  });
  await A.win.locator('.msg.theirs .file-chip', { hasText: 'lab-result.pdf' }).locator('.btn').first().click();
  const opened = await until(async () => A.app.evaluate(() => globalThis.__opened), 10_000, 200);
  const same = opened.v ? sha256(fs.readFileSync(opened.v)) === sha256(pdfBytes) : false;
  await A.win.screenshot({ path: path.join(out, 'A-chat-files.png') });
  // Reception is not in this chat: the server won't show her the messages or the files.
  const desk = (await api('/api/login', { email: 'desk@test.local', password: deskTemp, deviceId: 'test-desk-chat' })).body.token;
  tokens.desk = desk;
  const fileId = (await pool.query("SELECT id FROM chat_files WHERE name = 'lab-result.pdf'")).rows[0]?.id;
  const deskRead = (await api(`/api/chat/conversations/${dmId}/messages`, null, desk)).status;
  const deskFile = (await fetch(`${SERVER}/api/chat/files/${fileId}`, { headers: { Authorization: `Bearer ${desk}` } })).status;
  const adminFile = await fetch(`${SERVER}/api/chat/files/${fileId}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
  check('chat-files', 'Photos and files can be sent in a chat: the photo shows inline, the file opens with the same bytes',
    !!img.v && !!chip.v && same && adminFile.ok,
    `photo shown on laptop A: ${!!img.v} (${img.ms} ms); 200 KB PDF listed: ${!!chip.v}, opened on A with the same bytes: ${same}`);
  check('chat-private', 'A 1:1 chat is private: someone else at the clinic can read neither its messages nor its files',
    deskRead === 404 && deskFile === 404,
    `Reception asking for the Admin–Doctor chat → ${deskRead}; for its PDF → ${deskFile}`);
});

await step('phase7: group chat and phone push', async () => {
  const doctorUid = await userId('doctor@test.local');
  const deskUid = await userId('desk@test.local');
  // Reception's phone (the app closed): a Web Push subscription, as in Phase 3.
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  await api('/api/push/subscribe', { subscription: { endpoint: `https://127.0.0.1:${PUSH_PORT}/deskphone/desk`, keys: { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } } }, tokens.desk);
  const g = await api('/api/chat/conversations', { kind: 'group', title: 'Front desk', user_ids: [doctorUid, deskUid] }, tokens.admin);
  const onB = await until(async () => (await B.win.locator('.chat-item', { hasText: 'Front desk' }).count()) === 1, 10_000, 100);
  const before = pushed.filter((p) => p.path.startsWith('/deskphone/')).length;
  await api(`/api/chat/conversations/${g.body.conversation.id}/messages`, { id: crypto.randomUUID(), body: 'Luna’s owner is here' }, tokens.admin);
  const push = await until(async () => pushed.filter((p) => p.path.startsWith('/deskphone/')).length > before, 10_000, 100);
  const list = (await api('/api/chat/conversations', null, tokens.desk)).body.conversations ?? [];
  const deskSees = list.find((c) => c.id === g.body.conversation.id);
  check('chat-group', 'Group chats: the group appears for its members at once; a member with the app closed gets a phone notification',
    g.status === 200 && !!onB.v && !!push.v && deskSees?.unread >= 1,
    `"Front desk" (3 people) on laptop B after ${onB.ms} ms; push to Reception's phone: ${!!push.v} (${push.ms} ms); unread for Reception: ${deskSees?.unread}`);
});

await step('phase7: voice call', async () => {
  // Watch the call's connection from the test (the app makes its RTCPeerConnection when the call starts).
  for (const d of [A, B]) {
    await d.win.evaluate(() => {
      if (window.__pcs) return;
      const Orig = window.RTCPeerConnection;
      window.__pcs = [];
      window.RTCPeerConnection = class extends Orig {
        constructor(...a) {
          super(...a);
          window.__pcs.push(this);
        }
      };
    });
  }
  await go(A, `#/chat/${dmId}`);
  await go(B, `#/chat/${dmId}`);
  const callsBefore = await B.win.locator('.event-line.call').count();
  const t0 = Date.now();
  await A.win.locator('.conv-call').click();
  const ring = await until(async () => (await B.win.locator('.call-panel.phase-incoming').count()) === 1, 10_000, 50);
  await B.win.screenshot({ path: path.join(out, 'B-incoming-call.png') });
  await B.win.locator('.call-panel .call-btn.ok').click();
  const live = await until(async () => (await A.win.locator('.call-panel.phase-active').count()) === 1 && (await B.win.locator('.call-panel.phase-active').count()) === 1, 15_000, 100);
  await sleep(2500);
  const audio = async (d) => d.win.evaluate(async () => {
    const pc = window.__pcs[window.__pcs.length - 1];
    if (!pc) return 0;
    let bytes = 0;
    (await pc.getStats()).forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') bytes += r.bytesReceived ?? 0;
    });
    return bytes;
  });
  const [aBytes, bBytes] = [await audio(A), await audio(B)];
  const timer = (await A.win.locator('.call-panel .call-label').innerText()).trim();
  await A.win.screenshot({ path: path.join(out, 'A-in-call.png') });
  await B.win.locator('.call-panel .call-btn').first().click(); // mute
  const muted = (await B.win.locator('.call-panel .call-btn.on').count()) === 1;
  await A.win.locator('.call-panel .call-btn.bad').click(); // hang up
  const ended = await until(async () => (await B.win.locator('.call-panel.phase-active').count()) === 0, 5000, 100);
  const logged = await until(async () => (await B.win.locator('.event-line.call').count()) > callsBefore, 5000, 100);
  const line = logged.v ? (await B.win.locator('.event-line.call').last().innerText()).trim() : '';
  check('call', 'Voice calls: one laptop calls, the other rings and answers, audio flows both ways, mute and hang up work, and the call is logged in the chat',
    !!ring.v && !!live.v && aBytes > 1000 && bBytes > 1000 && muted && !!ended.v && !!logged.v,
    `B rang ${ring.ms} ms after A pressed Call; connected ${live.ms} ms after answering; audio received A ${aBytes} B ${bBytes} bytes in 2.5 s; A's timer "${timer}"; mute: ${muted}; B's call ended when A hung up: ${!!ended.v}; chat line: "${line.replace(/\s+/g, ' ')}" (${Date.now() - t0} ms in all)`);
});

await step('phase7: declined and missed calls', async () => {
  await sleep(3500); // the last call's "Call ended" card goes away
  const before = await chatCount();
  await A.win.locator('.conv-call').click();
  await until(async () => (await B.win.locator('.call-panel.phase-incoming').count()) === 1, 10_000, 50);
  await B.win.locator('.call-panel .call-btn.bad').click(); // decline
  const declined = await until(async () => (await A.win.locator('.call-panel.phase-ended').count()) === 1, 5000, 50);
  const declinedText = declined.v ? (await A.win.locator('.call-panel .call-label').innerText()).trim() : '';
  // Reception isn't signed in anywhere: the call can't ring, and shows as a missed call in her chat.
  await sleep(3500);
  const deskUid = await userId('desk@test.local');
  await go(A, '#/people');
  await A.win.locator(`.person-tile[data-user="${deskUid}"] .pt-actions .btn`).nth(1).click(); // Call
  const unavailable = await until(async () => (await A.win.locator('.call-panel.phase-ended').count()) === 1, 10_000, 50);
  const unavailableText = unavailable.v ? (await A.win.locator('.call-panel .call-label').innerText()).trim() : '';
  const r = await until(async () => {
    const rows = (await pool.query("SELECT body FROM chat_messages WHERE kind = 'call' ORDER BY seq DESC LIMIT 2")).rows.map((x) => JSON.parse(x.body).status);
    return rows.length === 2 && rows[0] === 'missed' && rows[1] === 'declined' && rows;
  }, 5000, 100);
  const deskList = (await api('/api/chat/conversations', null, tokens.desk)).body.conversations ?? [];
  const missedForDesk = deskList.some((c) => c.kind === 'direct' && c.last_message?.kind === 'call' && c.unread >= 1);
  check('call-missed', 'A declined call tells the caller; a call to someone not signed in shows as a missed call in their chat',
    !!declined.v && !!unavailable.v && !!r.v && missedForDesk && (await chatCount()) === before + 2,
    `A was told: "${declinedText}", then "${unavailableText}"; recorded: ${JSON.stringify(r.v)}; Reception has an unread missed call: ${missedForDesk}`);
  chatMessagesBeforeBackup = await chatCount();
});

// ---------------------------------------------------------------- @-mentions, voice messages, owners calling (28 Nov 2026)
await step('phase7: @-mention', async () => {
  const doctorUid = await userId('doctor@test.local');
  const group = (await pool.query("SELECT id FROM chat_conversations WHERE title = 'Front desk'")).rows[0].id;
  await go(B, '#/chat');
  await go(A, `#/chat/${group}`);
  await A.win.waitForSelector('.composer textarea');
  await A.win.locator('.composer textarea').pressSequentially('Please check Luna @Dr', { delay: 20 });
  const picker = await until(async () => (await A.win.locator('.mention-pick button').count()) > 0, 5000, 100);
  const choice = picker.v ? (await A.win.locator('.mention-pick button.on').innerText()).trim() : '';
  await A.win.keyboard.press('Enter'); // picks the person
  await A.win.locator('.composer textarea').pressSequentially('before the surgery', { delay: 10 });
  await A.win.keyboard.press('Enter'); // sends
  const at = await until(async () => (await B.win.locator('.chat-item', { hasText: 'Front desk' }).locator('.ci-at').count()) === 1, 10_000, 100);
  await B.win.locator('.chat-item', { hasText: 'Front desk' }).click();
  const highlighted = await until(async () => /Dr\. Assistant/.test(await B.win.locator('.msg.mentions-me .mention.me').last().innerText({ timeout: 300 })), 10_000, 100);
  const stored = (await pool.query("SELECT mentions FROM chat_messages WHERE body LIKE 'Please check Luna%' ORDER BY seq DESC LIMIT 1")).rows[0]?.mentions ?? [];
  const cleared = await until(async () => (await B.win.locator('.chat-item', { hasText: 'Front desk' }).locator('.ci-at').count()) === 0, 5000, 100);
  await B.win.screenshot({ path: path.join(out, 'B-mention.png') });
  check('chat-mention', '@-mentions: typing @ offers the chat’s people; the person mentioned sees an "@" on the chat and the mention highlighted',
    !!picker.v && /Dr\. Assistant/.test(choice) && !!at.v && !!highlighted.v && stored.length === 1 && stored[0] === doctorUid && !!cleared.v,
    `picker offered "${choice}"; "@" on the Doctor's chat list after ${at.ms} ms; highlighted on laptop B: ${!!highlighted.v}; stored mentions: ${JSON.stringify(stored)}; "@" gone once read: ${!!cleared.v}`);
});

await step('phase7: voice message', async () => {
  await go(A, `#/chat/${dmId}`);
  await go(B, `#/chat/${dmId}`);
  await B.win.waitForSelector('.composer .send.mic');
  await B.win.locator('.composer .send.mic').click();
  await B.win.waitForSelector('.rec-bar', { timeout: 5000 });
  await sleep(2200);
  await B.win.locator('.rec-bar .rec-send').click();
  const onA = await until(async () => (await A.win.locator('.msg.theirs .voice').count()) > 0, 15_000, 100);
  const row = (await pool.query("SELECT file FROM chat_messages WHERE file->>'mime' LIKE 'audio/%' ORDER BY seq DESC LIMIT 1")).rows[0]?.file;
  const shown = onA.v ? (await A.win.locator('.msg.theirs .voice .voice-time').last().innerText()).trim() : '';
  await A.win.locator('.msg.theirs .voice .voice-play').last().click();
  await sleep(1300);
  const played = await A.win.locator('.msg.theirs .voice audio').last().evaluate((a) => a.currentTime).catch(() => 0);
  await A.win.screenshot({ path: path.join(out, 'A-voice.png') });
  check('chat-voice', 'Voice messages: record in the message box, send; the other laptop shows the length and plays it',
    !!onA.v && !!row && row.duration >= 1.5 && row.duration <= 4 && /^0:0[1-4]$/.test(shown) && played > 0.3,
    `voice message on laptop A after ${onA.ms} ms (${row?.mime}, ${row?.size} bytes, ${row?.duration} s, shown "${shown}"); played on A: ${played.toFixed(2)} s in 1.3 s`);
});

await step('phase7: owners calling the clinic', async () => {
  // Calls at any time (29 Nov 2026); OWNER_CALLS_HOURS_ONLY=1 limits them to the opening hours of online booking
  // (Sat–Wed 5–10 PM, Cairo time).
  const { clinicOpenNow, ownerCallsOpenNow } = await import(path.resolve('server/booking.mjs'));
  const hoursOnly = process.env.OWNER_CALLS_HOURS_ONLY;
  const times = [['2026-11-28T16:00:00Z', true], ['2026-11-28T14:59:00Z', false], ['2026-11-28T20:00:00Z', false], ['2026-11-26T16:00:00Z', false]];
  delete process.env.OWNER_CALLS_HOURS_ONLY;
  const anyTime = times.every(([iso]) => ownerCallsOpenNow(Date.parse(iso)));
  process.env.OWNER_CALLS_HOURS_ONLY = '1';
  const hours = anyTime && times.every(([iso, want]) => clinicOpenNow(Date.parse(iso)) === want && ownerCallsOpenNow(Date.parse(iso)) === want);
  if (hoursOnly === undefined) delete process.env.OWNER_CALLS_HOURS_ONLY;
  else process.env.OWNER_CALLS_HOURS_ONLY = hoursOnly;
  // The Admin ticks "Answers customer calls" for themself (Settings → Users).
  await go(A, '#/settings?tab=users');
  await A.win.locator('tr.link', { hasText: ADMIN.email }).click();
  await A.win.locator('.dialog input[name=answers-calls]').check();
  await A.win.locator('.dialog footer .btn.primary').click();
  await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'users' AND data->>'email' = $1 AND (data->>'answers_calls')::int = 1", [ADMIN.email])).rowCount === 1, 10_000, 200);
  // An owner with a page link.
  const owner = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'owners' AND NOT deleted AND data->>'status' = 'ACTIVE' AND EXISTS (SELECT 1 FROM rows p WHERE p.tbl = 'pets' AND p.data->>'owner_id' = rows.id) ORDER BY id LIMIT 1")).rows[0];
  let token = owner.data.portal_token;
  if (!token) {
    token = crypto.randomBytes(24).toString('base64url');
    await api('/api/sync/push', { changes: [{ tbl: 'owners', id: owner.id, op: 'upsert', at: nowIso(), cols: { portal_token: token, updated_at: nowIso() } }] }, tokens.admin);
  }
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: 'en-GB' });
  await ctx.grantPermissions(['microphone'], { origin: SERVER });
  const page = await ctx.newPage();
  try {
    await page.goto(`${SERVER}/o/${token}`);
    await page.waitForSelector('.call-online', { timeout: 15_000 });
    await go(A, '#/');
    const t0 = Date.now();
    await page.locator('.call-online').click();
    const ring = await until(async () => (await A.win.locator('.call-panel.phase-incoming').count()) === 1, 15_000, 50);
    const panel = ring.v ? (await A.win.locator('.call-panel').innerText()).replace(/\s+/g, ' ') : '';
    await A.win.screenshot({ path: path.join(out, 'A-customer-call.png') });
    await A.win.locator('.call-panel .call-btn.ok').click();
    const live = await until(async () => (await A.win.locator('.call-panel.phase-active').count()) === 1 && /Connected|متصل/.test(await page.locator('.call-sheet').innerText()), 15_000, 100);
    await sleep(2500);
    const aBytes = await A.win.evaluate(async () => {
      const pc = window.__pcs[window.__pcs.length - 1];
      let b = 0;
      (await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') b += r.bytesReceived ?? 0; });
      return b;
    });
    await page.screenshot({ path: path.join(out, 'owner-page-call.png') });
    await page.locator('.call-sheet .hangup').click();
    const ended = await until(async () => (await A.win.locator('.call-panel.phase-active').count()) === 0, 5000, 100);
    check('owner-call', 'Owners can call the clinic from their page at any time (or only in opening hours if set): it rings the staff chosen to answer, shows who is calling, and audio flows',
      hours && !!ring.v && panel.includes(owner.data.full_name) && /Customer call|مكالمة عميل/.test(panel) && !!live.v && aBytes > 1000 && !!ended.v,
      `any time by default, and with OWNER_CALLS_HOURS_ONLY=1 Sat 6 PM open, 4:59 PM, 10 PM and Thursday closed: ${hours}; Admin's laptop rang ${ring.ms} ms after the owner pressed Call (${Date.now() - t0} ms in all): "${panel.slice(0, 80)}"; connected: ${!!live.v}; audio from the owner: ${aBytes} bytes in 2.5 s; ended when the owner hung up: ${!!ended.v}`);

    // Nobody can take it (the only answerer declines): the owner is told, and the answerers get a missed-call notice.
    await sleep(3500);
    const notesBefore = Number((await pool.query("SELECT COUNT(*) n FROM notifications WHERE kind = 'ownercall'")).rows[0].n);
    await page.locator('.call-sheet .btn').last().click().catch(() => {}); // close the "Call ended" card if still there
    await page.locator('.call-online').click();
    await until(async () => (await A.win.locator('.call-panel.phase-incoming').count()) === 1, 15_000, 50);
    await A.win.locator('.call-panel .call-btn.bad').click(); // decline
    const told = await until(async () => /No one could answer|لا يوجد من يرد/.test(await page.locator('.call-sheet').innerText()), 10_000, 100);
    const note = await until(async () => (await pool.query("SELECT data FROM notifications WHERE kind = 'ownercall' ORDER BY created_at DESC LIMIT 1")).rows[0], 5000, 100);
    const bellUp = await until(async () => (await bell(A)) > 0, 10_000, 200);
    check('owner-call-missed', 'A customer call nobody takes: the owner is told (with WhatsApp to the clinic), and the people who answer calls get a missed-call notice to call back',
      !!told.v && !!note.v && note.v.data?.owner === owner.data.full_name && Number((await pool.query("SELECT COUNT(*) n FROM notifications WHERE kind = 'ownercall'")).rows[0].n) === notesBefore + 1 && !!bellUp.v,
      `owner's page said "${told.v ? (await page.locator('.call-sheet .call-state').innerText()).trim() : '-'}"; notice: ${JSON.stringify(note.v?.data ?? null)}; on the Admin's bell: ${!!bellUp.v}`);
  } finally {
    await browser.close();
  }
  chatMessagesBeforeBackup = await chatCount();
});

// ---------------------------------------------------------------- Phase 2: offline robustness
const tomorrow = (() => {
  const d = new Date(Date.now() + 86400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
async function editOwner(d, id, { phone, address, notes }) {
  await go(d, `#/owners/${id}/edit`);
  await d.win.waitForSelector('form textarea');
  if (phone) await d.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill(phone);
  if (address) await d.win.getByLabel(/العنوان|Address/).fill(address);
  if (notes) await d.win.locator('form textarea').fill(notes);
  await d.win.locator('.actionbar .btn.primary').click();
  await d.win.waitForFunction((x) => location.hash === `#/owners/${x}`, id);
}
async function newInvoice(d, ownerName) {
  await go(d, '#/invoices/new');
  await d.win.locator('.main input[type=search]').first().fill(ownerName);
  await d.win.locator('.picker button').first().click();
  await d.win.locator('select').nth(1).selectOption({ index: 1 });
  await d.win.locator('.actionbar .btn.primary').click();
  await d.win.waitForSelector('.pagehead h1');
  return (await d.win.locator('.pagehead h1').innerText()).trim();
}
async function book(d, petName, time) {
  await go(d, `#/appointments?view=day&date=${tomorrow}`);
  await d.win.locator('.slot.add').first().click();
  await d.win.locator('.dialog input[type=search]').fill(petName);
  await d.win.locator('.picker button').first().click();
  await d.win.locator('.dialog input[type=datetime-local]').fill(`${tomorrow}T${time}`);
  await saveApptDialog(d);
  await d.win.waitForSelector('.dialog', { state: 'detached', timeout: 5000 });
}
/**
 * Save the open appointment dialog. A time outside the working hours (15 Dec 2026; by default the published
 * Sat–Wed 5–10 PM) asks first: the tests book at such times on purpose, so they answer "Save anyway", as staff would.
 */
async function saveApptDialog(d) {
  await d.win.locator('.dialog footer .btn.primary').click();
  await d.win.waitForFunction(() => !document.querySelector('.dialog') || document.querySelector('.dialog .note.warn .btn.primary'), null, { timeout: 5000 });
  const anyway = d.win.locator('.dialog .note.warn .btn.primary');
  if (await anyway.count()) await anyway.click();
}
/** Every synced table of a device's database file, as comparable text. */
function snapshot(dataDir) {
  const db = new SQL.Database(fs.readFileSync(path.join(dataDir, 'clinic.sqlite')));
  const out = {};
  for (const t of ['users', 'owners', 'pets', 'visits', 'prescriptions', 'vaccinations', 'appointments', 'invoices', 'invoice_items', 'payments', 'price_items', 'vaccine_types', 'clinic_settings']) {
    const r = db.exec(`SELECT * FROM ${t} ORDER BY id`)[0];
    out[t] = r ? JSON.stringify(r.values) : '[]';
  }
  db.close();
  return out;
}
const localState = (dataDir, sql) => {
  const db = new SQL.Database(fs.readFileSync(path.join(dataDir, 'clinic.sqlite')));
  const r = db.exec(sql)[0]?.values ?? [];
  db.close();
  return r;
};

// ---------------------------------------------------------------- lab extranet (change request 20 Nov 2026, schema v24)
await step('lab extranet', async () => {
  const admin = (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND lower(data->>'email') = lower($1)", [ADMIN.email])).rows[0].id;
  const adminId = () => admin;
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY data->>'name' = 'Luna' DESC, id LIMIT 1")).rows[0];
  const owner = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [pet.data.owner_id])).rows[0].data;
  // The Admin gives the lab's doctor an account on laptop A: Settings → Lab extranet.
  await go(A, '#/settings?tab=lab');
  await A.win.locator('.tab-enter .section > header .btn.primary').click();
  const dlg = A.win.locator('.dialog');
  await dlg.locator('input[type=text]').nth(0).fill('Dr. Sara Nabil');
  await dlg.locator('input[type=text]').nth(1).fill('VetLab Giza');
  await dlg.locator('input[type=email]').fill('lab@vetlab.test');
  await dlg.locator('footer .btn.primary').click();
  await A.win.waitForSelector('.dialog .invite-text');
  const temp = (await A.win.locator('.dialog .temp-pw b').innerText()).trim();
  const invite = await A.win.locator('.dialog .invite-text').innerText();
  await A.win.screenshot({ path: path.join(out, 'A-lab-invite.png') });
  await A.win.keyboard.press('Escape');
  const acct = await until(async () => (await pool.query("SELECT data FROM rows WHERE tbl = 'users' AND data->>'email' = 'lab@vetlab.test' AND data->>'role' = 'LAB'")).rows[0], 15_000);
  const labId = acct.v?.data.id;
  // A lab account can never use the app's sign-in (it would receive every record).
  const appLogin = (await api('/api/login', { email: 'lab@vetlab.test', password: temp, deviceId: 'lab-try' })).status;
  // The vet asks for tests (as a lab request saved on a device).
  const reqId = crypto.randomUUID();
  const at = nowIso();
  const pushed = await api('/api/sync/push', { changes: [{ tbl: 'test_requests', id: reqId, op: 'upsert', at, cols: {
    id: reqId, pet_id: pet.id, visit_id: null, kind: 'LAB', items: 'liver.alt_gpt,liver.ast_got,kidney.urea_bun,kidney.creatinine,minerals.sodium', other: null,
    notes: 'Vomiting for 3 days', status: 'REQUESTED', requested_by: adminId(), requested_at: at, created_at: at, updated_at: at,
  } }] }, tokens.admin);
  // The lab doctor's browser: a report as a PDF with text.
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const rp = await browser.newPage();
  await rp.setContent(`<html><body style="font-family:Arial;padding:30px"><h2>VetLab Giza</h2><p>Patient: ${pet.data.name} &nbsp; Date: today</p>
    <table style="width:100%;font-size:15px"><tr><th align=left>Test</th><th align=left>Result</th><th align=left>Unit</th><th align=left>Reference</th></tr>
    <tr><td>ALT (SGPT)</td><td>85</td><td>U/L</td><td>10 - 100</td></tr><tr><td>AST (SGOT)</td><td>120 H</td><td>U/L</td><td>0 - 48</td></tr>
    <tr><td>Urea</td><td>62</td><td>mg/dL</td><td>15 - 34</td></tr><tr><td>Creatinine</td><td>2.4 H</td><td>mg/dL</td><td>0.8 - 1.8</td></tr>
    <tr><td>WBC</td><td>12.5</td><td>x10^9/L</td><td>5.5 - 19.5</td></tr></table></body></html>`);
  const reportPdf = path.join(out, 'lab-report.pdf');
  await rp.pdf({ path: reportPdf, format: 'A4' });
  const lab = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const labErrors = [];
  lab.on('pageerror', (e) => labErrors.push(String(e)));
  await lab.goto(`${SERVER}/lab`);
  await lab.getByRole('button', { name: 'English' }).click();
  await lab.fill('input[type=email]', 'lab@vetlab.test');
  await lab.fill('input[type=password]', temp);
  await lab.click('button[type=submit]');
  await lab.waitForSelector('text=Choose your password');
  const pws = lab.locator('input[type=password]');
  await pws.nth(0).fill(temp);
  await pws.nth(1).fill('Lab-own-2026');
  await pws.nth(2).fill('Lab-own-2026');
  await lab.click('button[type=submit]');
  await lab.waitForSelector('text=Tests requested by the vets');
  const requested = await until(async () => (await lab.locator('button.item', { hasText: pet.data.name }).count()) > 0, 10_000, 300);
  await lab.screenshot({ path: path.join(out, 'lab-home.png'), fullPage: true });
  // Without the page's own header, a POST is refused (another site can't post for a signed-in lab doctor).
  const csrf = await lab.evaluate(async () => (await fetch('/lab/api/logout', { method: 'POST' })).status);
  await lab.locator('button.item', { hasText: pet.data.name }).first().click();
  await lab.waitForSelector(`text=Upload results for ${pet.data.name}`);
  await lab.locator('input[type=file]').first().setInputFiles(reportPdf);
  await lab.waitForSelector('text=/Found \\d+ result/', { timeout: 30_000 });
  const read = await lab.$$eval('table.t.edit tbody tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('input')].map((i) => i.value)));
  await lab.screenshot({ path: path.join(out, 'lab-scanned.png'), fullPage: true });
  lab.once('dialog', (d) => d.accept());
  await lab.getByRole('button', { name: 'Save and send to the clinic' }).click();
  await lab.waitForSelector('text=/Sent: \\d+ result/', { timeout: 20_000 });
  await lab.screenshot({ path: path.join(out, 'lab-sent.png'), fullPage: true });
  // On the server: the report (with its bytes), the results pointing at it and the request, the request done, the audit trail.
  const results = (await pool.query("SELECT data FROM rows WHERE tbl = 'lab_results' AND data->>'request_id' = $1", [reqId])).rows.map((x) => x.data);
  const attId = results[0]?.attachment_id;
  const att = attId ? (await pool.query("SELECT data FROM rows WHERE tbl = 'attachments' AND id = $1", [attId])).rows[0]?.data : null;
  const fileOnServer = attId ? (await pool.query('SELECT size FROM files WHERE id = $1', [attId])).rowCount === 1 : false;
  const reqDone = (await pool.query("SELECT data->>'status' AS s FROM rows WHERE tbl = 'test_requests' AND id = $1", [reqId])).rows[0]?.s;
  const audited = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'audit_log' AND data->>'user_id' = $1", [labId])).rows[0].n);
  const creat = results.find((r) => r.analyte === 'Creatinine');
  // Laptop A gets the results and the report, and the vet is told.
  const onA = await until(async () => localState(A.dataDir, `SELECT COUNT(*) FROM lab_results WHERE request_id = '${reqId}' AND attachment_id IS NOT NULL`)[0][0] === results.length && results.length > 0, 20_000, 500);
  const told = await until(async () => (await pool.query("SELECT 1 FROM notifications WHERE kind = 'lab' AND user_id = $1", [adminId()])).rowCount > 0, 10_000);
  await go(A, `#/pets/${pet.id}?tab=labs`);
  const reportBtn = await until(async () => (await A.win.locator('.lab-source').count()) > 0, 10_000, 300);
  await A.win.screenshot({ path: path.join(out, 'A-lab-results.png'), fullPage: true });
  // The owner's page shows them (when the owner has one).
  const ownerToken = owner.portal_token;
  let ownerSees = null;
  if (ownerToken) {
    const d = await (await fetch(`${SERVER}/o/${ownerToken}/data`)).json();
    const p = (d.pets ?? []).find((x) => String(x.id) === String(pet.id));
    ownerSees = JSON.stringify(p?.labs ?? []).includes('Creatinine');
  }
  // The Admin switches the account off: the lab doctor's open session ends at once (after the device syncs).
  await go(A, '#/settings?tab=lab');
  await A.win.locator('.tab-enter table.t tbody tr', { hasText: 'Dr. Sara Nabil' }).click();
  await A.win.locator('.dialog input[type=checkbox]').uncheck();
  await A.win.locator('.dialog footer .btn.primary').click();
  const offOnServer = await until(async () => Number((await pool.query("SELECT data->>'is_active' AS a FROM rows WHERE tbl = 'users' AND id = $1", [labId])).rows[0]?.a) === 0, 15_000);
  const ended = await lab.evaluate(async () => (await fetch('/lab/api/me')).status);
  await browser.close();
  const readOk = read.length >= 5 && read.some((r) => r[0] === 'Creatinine' && r[1] === '2.4' && r[2] === 'mg/dL' && r[3] === '0.8' && r[4] === '1.8');
  check('lab-extranet', 'The Admin gives the lab doctor an account; on the purple lab extranet they choose a password, see the vet\'s request, upload a PDF that is read into results, and the results and report reach the server, the laptop, the vet and the owner\'s page',
    !!acct.v && invite.includes(`${SERVER}/lab`) && invite.includes(temp) && pushed.status === 200 && !!requested.v && readOk && results.length >= 5 &&
      att?.kind === 'LAB' && fileOnServer && reqDone === 'DONE' && audited >= results.length && creat?.value === 2.4 && creat?.ref_high === 1.8 &&
      !!onA.v && !!told.v && !!reportBtn.v && ownerSees !== false && labErrors.length === 0,
    `account made on laptop A and on the server: ${!!acct.v}; invite has the /lab link and temporary password: ${invite.includes(`${SERVER}/lab`) && invite.includes(temp)}; request listed on the extranet: ${!!requested.v}; read from the PDF: ${read.map((r) => `${r[0]}=${r[1]}`).join(', ')}; saved ${results.length} results + report (${att?.kind}, bytes on server: ${fileOnServer}); request ${reqDone}; audit rows by the lab: ${audited}; on laptop A: ${!!onA.v}; vet notified: ${!!told.v}; report button on the pet's Lab results: ${!!reportBtn.v}; owner's page: ${ownerSees ?? 'no owner page'}; page errors: ${labErrors.length}`);
  check('lab-extranet-locked', 'A lab account can\'t use the app\'s sign-in, can\'t be posted for by another site, and stops working when the Admin switches it off',
    appLogin === 401 && csrf === 403 && !!offOnServer.v && ended === 401,
    `app sign-in with the lab account → ${appLogin}; POST without the page's header → ${csrf}; switched off on laptop A → on the server: ${!!offOnServer.v}; lab doctor's session then → ${ended}`);
});

await step('consent form sent to sign at home', async () => {
  // Schema v26 (27 Nov 2026, change request): the form goes to the owner (PDF, WhatsApp, their page); they sign it at
  // home and upload a photo on their page; the clinic checks it.
  const pet = (await pool.query("SELECT p.id, p.data FROM rows p JOIN rows o ON o.tbl = 'owners' AND o.id = p.data->>'owner_id' WHERE p.tbl = 'pets' AND NOT p.deleted AND p.data->>'status' = 'ACTIVE' AND o.data->>'portal_token' IS NOT NULL ORDER BY p.data->>'name' = 'Luna' DESC LIMIT 1")).rows[0];
  const token = (await pool.query("SELECT data->>'portal_token' t FROM rows WHERE tbl = 'owners' AND id = $1", [pet.data.owner_id])).rows[0].t;
  const admin = (await pool.query("SELECT id FROM rows WHERE tbl = 'users' AND data->>'email' = $1", [ADMIN.email])).rows[0].id;
  const procedure = 'Dental cleaning (sync test)';
  await go(A, `#/pets/${pet.id}/consent/new`);
  await A.win.getByLabel(/الإجراء|Procedure/).first().fill(procedure);
  const sendFirst = await A.win.locator('.consent-how-send.on').count(); // sending is the default
  await A.win.locator('.actionbar .btn.primary').click();
  await A.win.waitForSelector('.consent-panel');
  await A.win.locator('.consent-on-page').check();
  await A.win.screenshot({ path: path.join(out, 'A-consent-sent.png'), fullPage: true });
  const row = await until(async () => (await pool.query("SELECT id, data FROM rows WHERE tbl = 'consents' AND data->>'procedure' = $1 AND (data->>'on_page')::int = 1", [procedure])).rows[0], 15_000);
  const cid = row.v?.id;
  // The desktop app makes the PDF for the owner's page; its bytes reach the server.
  const withPdf = await until(async () => {
    const d = await (await fetch(`${SERVER}/o/${token}/data`)).json();
    return (d.consents ?? []).find((c) => c.id === cid && c.pdf);
  }, 30_000, 500);
  const pdfRes = withPdf.v ? await fetch(`${SERVER}/o/${token}/f/${withPdf.v.pdf}?download=1`) : null;
  const pdfOk = !!pdfRes && pdfRes.status === 200 && (await pdfRes.arrayBuffer()).byteLength > 1000;
  const docRes = await fetch(`${SERVER}/o/${token}/doc/consent/${cid}?lang=en`);
  const docHtml = await docRes.text();

  // The owner, on their phone: the home page says a form is waiting; they open it and upload a photo of the signed page.
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  phone.on('pageerror', (e) => errors.push(String(e)));
  await phone.goto(`${SERVER}/o/${token}/doc/consent/${cid}?lang=en`);
  const photo = path.join(out, 'consent-signed-photo.png');
  await phone.locator('.sheet').screenshot({ path: photo }); // stands in for the photo of the signed page
  await phone.goto(`${SERVER}/o/${token}?lang=en`);
  await phone.waitForSelector('.hello');
  const homeCard = await phone.locator('a.consent-alert').count();
  await phone.locator('a.consent-alert').click();
  await phone.waitForSelector(`#consent-${cid}`);
  await phone.screenshot({ path: path.join(out, 'owner-page-consent.png'), fullPage: true });
  const [chooser] = await Promise.all([phone.waitForEvent('filechooser'), phone.locator(`#consent-${cid} .consent-upload`).click()]);
  await chooser.setFiles(photo);
  await phone.waitForSelector(`#consent-${cid} .book-msg.ok`, { timeout: 15_000 });
  await phone.screenshot({ path: path.join(out, 'owner-page-consent-sent.png'), fullPage: true });
  const back = (await pool.query("SELECT data FROM rows WHERE tbl = 'consents' AND id = $1", [cid])).rows[0].data;
  const att = back.signed_file_id ? (await pool.query("SELECT data FROM rows WHERE tbl = 'attachments' AND id = $1", [back.signed_file_id])).rows[0]?.data : null;
  const bytesOnServer = back.signed_file_id ? (await pool.query('SELECT 1 FROM files WHERE id = $1', [back.signed_file_id])).rowCount === 1 : false;
  const audited = (await pool.query("SELECT 1 FROM rows WHERE tbl = 'audit_log' AND data->>'record_id' = $1 AND data->>'diff' LIKE '%owner page%'", [cid])).rowCount > 0;
  const told = await until(async () => (await pool.query("SELECT 1 FROM notifications WHERE kind = 'consent' AND user_id = $1 AND data->>'consent_id' = $2", [admin, cid])).rowCount > 0, 10_000);
  // Someone else's link, or a file that is not a photo / PDF, is refused.
  const other = (await pool.query("SELECT data->>'portal_token' t FROM rows WHERE tbl = 'owners' AND data->>'portal_token' IS NOT NULL AND data->>'portal_token' <> $1 LIMIT 1", [token])).rows[0]?.t;
  const post = (tk, data) => fetch(`${SERVER}/o/${tk}/consent/${cid}/upload`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: { name: 'x', data } }) }).then((r) => r.status);
  const wrongOwner = other ? await post(other, fs.readFileSync(photo).toString('base64')) : 404;
  const notAFile = await post(token, Buffer.from('<script>alert(1)</script>').toString('base64'));

  // Laptop A: the dashboard asks someone to check it; the Admin opens it, sees the photo, accepts it.
  const onA = await until(async () => localState(A.dataDir, `SELECT status FROM consents WHERE id = '${cid}'`)[0]?.[0] === 'RECEIVED', 20_000, 500);
  await go(A, '#/');
  const dash = await until(async () => (await A.win.locator('.attn-consents').count()) > 0, 10_000, 300);
  await go(A, `#/consents/${cid}`);
  const preview = await until(async () => (await A.win.locator('.consent-copy img').count()) > 0, 15_000, 300);
  await A.win.screenshot({ path: path.join(out, 'A-consent-received.png'), fullPage: true });
  await A.win.locator('.accept-consent').click();
  const signed = await until(async () => (await pool.query("SELECT data FROM rows WHERE tbl = 'consents' AND id = $1 AND data->>'status' = 'SIGNED'", [cid])).rows[0]?.data, 15_000);
  const ownerSees = await until(async () => ((await (await fetch(`${SERVER}/o/${token}/data`)).json()).consents ?? []).find((c) => c.id === cid && c.status === 'SIGNED' && c.signed_file), 10_000);
  // Signed: the owner can't send another, and nobody changes it.
  const lateUpload = await post(token, fs.readFileSync(photo).toString('base64'));
  const at = nowIso();
  const reword = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: cid, op: 'upsert', at, cols: { procedure: 'Something else', updated_at: at } }] }, tokens.admin);
  const reopen = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: cid, op: 'upsert', at, cols: { status: 'AWAITING', updated_at: at } }] }, tokens.admin);
  // A form still waiting can't be reworded, and only the server marks one as received from the owner.
  const wid = crypto.randomUUID();
  const waitingForm = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: wid, op: 'upsert', at, cols: { id: wid, pet_id: pet.id, procedure: 'X-ray under sedation', anaesthesia: 1, status: 'AWAITING', sent_at: at, on_page: 0, created_at: at, updated_at: at } }] }, tokens.desk);
  const rewordWaiting = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: wid, op: 'upsert', at, cols: { procedure: 'Spay', updated_at: at } }] }, tokens.desk);
  const fakeReceived = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: wid, op: 'upsert', at, cols: { status: 'RECEIVED', updated_at: at } }] }, tokens.desk);
  const deskCancel = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: wid, op: 'upsert', at, cols: { status: 'CANCELLED', updated_at: at } }] }, tokens.desk);
  const unsignedSigned = await api('/api/sync/push', { changes: [{ tbl: 'consents', id: crypto.randomUUID(), op: 'upsert', at, cols: { pet_id: pet.id, procedure: 'Y', status: 'SIGNED', created_at: at, updated_at: at } }] }, tokens.desk);
  await browser.close();
  check('consent-sent-home', 'A consent form is sent to the owner instead of signed at the clinic: on their page they download it (PDF), upload a photo of the signed page, and the clinic is told, checks it and accepts it',
    sendFirst === 1 && !!cid && pdfOk && docRes.status === 200 && docHtml.includes(procedure) && homeCard === 1 && back.status === 'RECEIVED' && back.method === 'OWNER_PAGE' &&
      att?.kind === 'DOCUMENT' && bytesOnServer && audited && !!told.v && !!onA.v && !!dash.v && !!preview.v && signed.v?.reviewed_by === admin && !!ownerSees.v && errors.length === 0,
    `"send it" is the default: ${sendFirst === 1}; on the owner's page: ${!!cid}; PDF made on laptop A and downloadable: ${pdfOk}; form as a page: ${docRes.status}, has the procedure: ${docHtml.includes(procedure)}; home card: ${homeCard}; after the upload: ${back.status} via ${back.method}, file ${att?.kind} (bytes on server: ${bytesOnServer}), audit: ${audited}; Admin told: ${!!told.v}; on laptop A: ${!!onA.v}, on the dashboard: ${!!dash.v}, photo shown: ${!!preview.v}; accepted by the Admin: ${signed.v?.status ?? 'no'}; owner sees it signed with their copy: ${!!ownerSees.v}; page errors: ${errors.length}`);
  check('consent-sent-home-locked', 'Only that owner can send it back, only a photo or PDF, only while it waits; a sent form is never reworded, only the server marks one received, and a signed one never changes',
    wrongOwner === 404 && notAFile === 400 && lateUpload === 404 && reword.body.rejected?.length === 1 && reopen.body.rejected?.length === 1 &&
      waitingForm.body.rejected?.length === 0 && rewordWaiting.body.rejected?.length === 1 && fakeReceived.body.rejected?.length === 1 && deskCancel.body.rejected?.length === 0 && unsignedSigned.body.rejected?.length === 1,
    `another owner's link → ${wrongOwner}; a file that isn't a photo or PDF → ${notAFile}; after it was accepted → ${lateUpload}; rewording the signed form: ${reword.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; reopening it: ${reopen.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; assistant sends a form: ${waitingForm.body.rejected?.[0]?.reason ?? 'accepted'}; rewording it while it waits: ${rewordWaiting.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; a device marking it received: ${fakeReceived.body.rejected?.[0]?.reason ?? 'ACCEPTED'}; cancelling it: ${deskCancel.body.rejected?.[0]?.reason ?? 'accepted'}; "signed" without a signature: ${unsignedSigned.body.rejected?.[0]?.reason ?? 'ACCEPTED'}`);
});

await step('phase2: both laptops offline', async () => {
  const owners = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'owners' AND NOT deleted AND data->>'status' = 'ACTIVE' AND data->>'full_name' NOT LIKE 'Load Owner%' ORDER BY id LIMIT 2")).rows;
  const [X, Y] = owners;
  const pets = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY id DESC LIMIT 2")).rows;
  await stopServer(); // the clinic's internet is down: both laptops carry on
  await editOwner(A, X.id, { phone: '01011112222' });
  await editOwner(B, X.id, { address: 'Address typed on laptop B' });
  await editOwner(A, Y.id, { notes: 'Note from laptop A' });
  await sleep(1100);
  await editOwner(B, Y.id, { notes: 'Note from laptop B (later)' });
  const tmpA = await newInvoice(A, X.data.full_name);
  const tmpB = await newInvoice(B, Y.data.full_name);
  // 13:00 / 13:10: outside online-booking hours (17:00–22:00 Cairo), so the owner-page booking above can't have taken
  // the slot first. It did at 15:00 when the test ran on a Friday (no booking that day: the first free slot was
  // Saturday 17:00 Cairo = 15:00 on a UTC machine) and the overlap warning stopped this step. Clear of the demo's 12:00.
  await book(A, pets[0].data.name, '13:00');
  await book(B, pets[1].data.name, '13:10'); // overlaps; neither laptop can know
  await go(B, `#/pets/${pets[1].id}/visits/new`);
  await B.win.locator('.actionbar .btn.primary').click(); // pet, date and type are enough
  await B.win.waitForSelector('.dialog');
  await B.win.keyboard.press('Escape');
  await B.win.screenshot({ path: path.join(out, 'B-offline-waiting.png') });
  // The doctor signs out with the internet still down; then the receptionist signs in on the same laptop.
  await signOut(B);
  await sleep(500);
  const kept = localState(B.dataDir, `SELECT COUNT(*) FROM sync_outbox WHERE user_id = '${doctorId}'`)[0][0];
  await startServer();
  await A.win.locator('.sync-badge').click();
  const deskWay = await signIn(B, 'desk@test.local', deskTemp, { newPassword: 'Desk-own-2026' });
  // Both laptops and the server settle on the same data.
  const settled = await until(async () => {
    await A.win.locator('.sync-badge').click().catch(() => {});
    await sleep(800);
    const a = snapshot(A.dataDir);
    const b = snapshot(B.dataDir);
    const diff = Object.keys(a).filter((t) => a[t] !== b[t]);
    return diff.length === 0 && localState(A.dataDir, 'SELECT COUNT(*) FROM sync_outbox')[0][0] === 0 && localState(B.dataDir, 'SELECT COUNT(*) FROM sync_outbox')[0][0] === 0 && { a };
  }, 60_000, 1000);
  const x = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [X.id])).rows[0].data;
  const y = (await pool.query("SELECT data FROM rows WHERE tbl = 'owners' AND id = $1", [Y.id])).rows[0].data;
  const tmpLeft = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'invoices' AND data->>'number' LIKE 'TMP-%'")).rows[0].n);
  const dupNumbers = Number((await pool.query("SELECT COUNT(*) - COUNT(DISTINCT data->>'number') d FROM rows WHERE tbl = 'invoices'")).rows[0].d);
  const visit = (await pool.query("SELECT versions FROM rows WHERE tbl = 'visits' AND data->>'pet_id' = $1 ORDER BY seq DESC LIMIT 1", [pets[1].id])).rows[0];
  const visitBy = visit ? String(visit.versions.pet_id).split('|')[2] : null;
  const doctorTokenLeft = localState(B.dataDir, `SELECT COUNT(*) FROM sync_state WHERE key = 'token:${doctorId}'`)[0][0];
  const overlapAdmin = (await notesFor('admin')).filter((n) => n.event === 'overlap').length;
  const docToken = (await api('/api/login', { email: 'doctor@test.local', password: DOCTOR_PW, deviceId: 'test-phone-2' })).body.token;
  const overlapDoctor = (await api('/api/notifications?limit=50', null, docToken)).body.items.filter((n) => n.event === 'overlap').length;
  const tables = settled.v ? Object.keys(settled.v.a).length : 0;
  check('offline-both', 'Both laptops work with no internet; after reconnecting they end with the same data (Phase 2 "done when")',
    !!settled.v && x.phone === '01011112222' && x.address === 'Address typed on laptop B' && y.notes === 'Note from laptop B (later)' && tmpLeft === 0 && dupNumbers === 0 && tmpA.startsWith('TMP-') && tmpB.startsWith('TMP-'),
    `${settled.v ? `laptops A and B identical in all ${tables} tables after ${Math.round(settled.ms / 1000)} s` : 'laptops still differ after 60 s'}; owner X: phone from A + address from B (both kept); owner Y notes: "${y.notes}" (the later edit); offline invoices ${tmpA} / ${tmpB} got real numbers, none left temporary, no duplicates`);
  check('offline-author', 'Changes made offline go out under the person who made them, even if someone else signs in next',
    kept > 0 && deskWay === 'changed' && visitBy === doctorId && Number(doctorTokenLeft) === 0,
    `doctor signed out with ${kept} changes unsent; the receptionist signed in on that laptop; the doctor's visit reached the server as the doctor's (an Assistant may not record visits): ${visitBy === doctorId}; the doctor's sign-in on that laptop was ended after sending: ${Number(doctorTokenLeft) === 0}`);
  check('offline-overlap', 'A double booking made on two laptops without internet is reported to both people after sync',
    overlapAdmin >= 1 && overlapDoctor >= 1, `"Double booking" notices: admin ${overlapAdmin}, doctor ${overlapDoctor}`);
});

await step('phase2: one bad change', async () => {
  // A note pasted with an invisible NUL character: Postgres refuses it. The other changes must still go in.
  const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const mk = (id, name) => ({ tbl: 'owners', id, op: 'upsert', at: nowIso(), cols: { id, full_name: name, phone: '01099990000', status: 'ACTIVE', created_at: nowIso(), updated_at: nowIso() } });
  const r = await api('/api/sync/push', { changes: [mk(ids[0], 'Good Owner 1'), mk(ids[1], 'Bad \u0000 Owner'), mk(ids[2], 'Good Owner 2')] }, tokens.admin);
  const stored = Number((await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'owners' AND id = ANY($1)", [ids])).rows[0].n);
  check('bad-change', 'One change the server cannot store no longer blocks the rest; it stays queued on the device',
    r.status === 200 && r.body.failed?.length === 1 && r.body.failed[0].id === ids[1] && stored === 2,
    `push answered ${r.status}; could not store: ${r.body.failed?.map((f) => f.id === ids[1] ? 'the NUL owner' : f.id).join(', ')}; stored: ${stored} of the 2 good ones`);
});

await step('phase2: device clock', async () => {
  // A laptop whose clock is set to 2099 must not win every later edit.
  const res = await fetch(`${SERVER}/health`);
  const id = (await pool.query("SELECT id FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'Good Owner 1'")).rows[0].id;
  await api('/api/sync/push', { changes: [{ tbl: 'owners', id, op: 'upsert', at: '2099-01-01T00:00:00.000Z', cols: { notes: 'from a laptop in 2099', updated_at: nowIso() } }] }, tokens.admin);
  await sleep(100);
  await api('/api/sync/push', { changes: [{ tbl: 'owners', id, op: 'upsert', at: new Date(Date.now() + 120_000).toISOString(), cols: { notes: 'a normal later edit', updated_at: nowIso() } }] }, tokens.admin);
  const row = (await pool.query("SELECT data, versions FROM rows WHERE tbl = 'owners' AND id = $1", [id])).rows[0];
  const pushRes = await fetch(`${SERVER}/api/notifications`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
  const serverTime = pushRes.headers.get('x-server-time');
  check('clock', 'A device clock set in the future cannot win every edit; devices are told the server time to correct their own',
    row.data.notes === 'a normal later edit' && !row.versions.notes.startsWith('2099') && !!serverTime && res.ok,
    `stored edit time capped (${row.versions.notes.slice(0, 19)}), so the later edit won: "${row.data.notes}"; server time sent to devices: ${serverTime}`);
});

await step('phase2: web app offline', async () => {
  // The phone/browser app opens with no connection and shows the records it already has.
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(SERVER);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('form button.signin');
  await page.locator('input[type=email]').fill(ADMIN.email);
  await page.locator('input[type=password]').fill(ADMIN.password);
  await page.locator('form button.signin').click();
  await page.waitForSelector('.topbar', { timeout: 30_000 });
  await sleep(1500);
  await stopServer();
  const t0 = Date.now();
  await page.reload();
  const ok = await page.waitForSelector('.topbar', { timeout: 15_000 }).then(() => true).catch(() => false);
  await page.evaluate(() => (location.hash = '#/owners'));
  await sleep(500);
  const n = await page.locator('tbody tr.link').count();
  await page.screenshot({ path: path.join(out, 'web-offline.png') });
  await browser.close();
  await startServer();
  check('web-offline', 'The phone / browser app opens without a connection and shows the clinic’s records', ok && n > 0,
    ok ? `with the server unreachable the app reopened in ${Date.now() - t0} ms, signed in, ${n} owners listed` : 'did not open offline');
});

// ---------------------------------------------------------------- Phase 4: files on the server, backup, restore, install
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let xray = null;
await step('phase4: files', async () => {
  // Laptop A adds an X-ray to a pet; it goes to the server's volume and appears on laptop B.
  const pet = (await pool.query("SELECT id, data FROM rows WHERE tbl = 'pets' AND NOT deleted AND data->>'status' = 'ACTIVE' ORDER BY id LIMIT 1")).rows[0];
  const bytes = crypto.randomBytes(300 * 1024);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-file-')), 'xray-left-leg.png');
  fs.writeFileSync(file, bytes);
  await A.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
  }, file);
  await go(A, `#/pets/${pet.id}?tab=files`);
  await A.win.locator('.btn.primary', { hasText: /رفع|Upload/ }).click();
  const up = await until(async () => (await pool.query("SELECT f.id, f.sha256 FROM files f JOIN rows r ON r.id = f.id AND r.tbl = 'attachments' WHERE r.data->>'file_name' = 'xray-left-leg.png'")).rows[0], 20_000, 300);
  xray = { id: up.v?.id, sha: sha(bytes), pet: pet.id };
  const onVolume = up.v ? sha(fs.readFileSync(path.join(filesDirNow, 'files', (await pool.query('SELECT clinic_id FROM files WHERE id = $1', [up.v.id])).rows[0].clinic_id, up.v.id))) : null;
  // Laptop B downloads it in the background (small enough to keep for offline use), and opens it.
  const onB = await until(async () => {
    const r = localState(B.dataDir, `SELECT hex(data) FROM attachment_blobs WHERE attachment_id = '${xray.id}'`)[0];
    return r && sha(Buffer.from(r[0], 'hex')) === xray.sha;
  }, 30_000, 500);
  await B.app.evaluate(({ shell }) => {
    globalThis.__opened = null;
    shell.openPath = async (p) => {
      globalThis.__opened = p;
      return '';
    };
  });
  await go(B, `#/pets/${pet.id}?tab=files`);
  await B.win.locator('.file-tile', { hasText: 'xray-left-leg.png' }).click();
  const opened = await until(async () => B.app.evaluate(() => globalThis.__opened), 10_000, 200);
  const openedSha = opened.v ? sha(fs.readFileSync(opened.v)) : null;
  await B.win.screenshot({ path: path.join(out, 'B-files.png') });
  check('files', 'A file added on one laptop is kept on the server’s volume and opens on the other laptop (also offline)',
    up.v?.sha256 === xray.sha && onVolume === xray.sha && !!onB.v && openedSha === xray.sha,
    `300 KB X-ray from laptop A: on the server volume, same bytes: ${onVolume === xray.sha}; downloaded on laptop B in the background: ${!!onB.v}; opened on B, same bytes: ${openedSha === xray.sha}`);
});

// ---------------------------------------------------------------- change request 15 Dec 2026: working hours, "How to use" videos
const sampleVideo = path.resolve('scripts/fixtures/sample-video.mp4');
let video = null;
/** Load a <video>, seek to 3 s; resolves with what happened. */
const playAndSeek = (loc) => loc.evaluate((v) => new Promise((resolve) => {
  const seek = () => {
    v.addEventListener('seeked', () => resolve({ duration: v.duration, at: v.currentTime }), { once: true });
    v.currentTime = 3;
  };
  if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
  v.addEventListener('error', () => resolve({ error: v.error && v.error.code }), { once: true });
  setTimeout(() => resolve({ timeout: true, readyState: v.readyState }), 10_000);
}));
const played = (r) => r.duration > 3.5 && Math.abs(r.at - 3) < 0.5;

await step('working hours sync', async () => {
  // The Admin changes the working days on laptop A: Wednesday closed, Thursday 10:00–12:00 (until now the published
  // hours, Saturday–Wednesday 17:00–22:00). Laptop B's appointments and online booking on the server follow.
  const rowOf = (day) => A.win.locator('.hours-row').nth([6, 0, 1, 2, 3, 4, 5].indexOf(day)); // the week starts on Saturday
  await go(A, '#/settings?tab=hours');
  const defaults = await A.win.locator('.hours-row input[type=time]').evaluateAll((l) => l.map((x) => x.value).join(' '));
  await rowOf(3).getByRole('checkbox').uncheck();
  await rowOf(4).getByRole('checkbox').check();
  await rowOf(4).locator('input[type=time]').first().fill('10:00');
  await rowOf(4).locator('input[type=time]').last().fill('12:00');
  await A.win.locator('.actionbar .btn.primary').click();
  const onServer = await until(async () => {
    const r = (await pool.query("SELECT data->>'working_hours' w FROM rows WHERE tbl = 'clinic_settings' AND NOT deleted")).rows[0];
    const w = r?.w ? JSON.parse(r.w) : null;
    return w && w[3] === null && w[4]?.open === '10:00' && w[4]?.close === '12:00' ? r.w : null;
  }, 10_000, 200);
  const onB = await until(async () => {
    const r = localState(B.dataDir, 'SELECT working_hours FROM clinic_settings')[0];
    return r?.[0] && r[0] === onServer.v;
  }, 15_000, 300);
  const next = (weekday) => {
    const d = new Date();
    d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  await go(B, `#/appointments?view=day&date=${next(3)}`);
  const closedNote = await B.win.locator('.note.warn').count();
  await B.win.screenshot({ path: path.join(out, 'B-wednesday-closed.png') });
  await go(B, `#/appointments?view=day&date=${next(4)}`);
  const thuRows = await B.win.locator('.slot:not(.off) .h').allInnerTexts() /* .off rows only make room for a booking outside the hours */;
  // Online booking offers the new hours: no Wednesdays, Thursdays 10:00–11:40 (20-minute slots).
  // The times owner pages offer (slotsFor, the same function as /o/<token>/slots; the public booking page was
  // switched off earlier in this run) and the hours the public page shows.
  const { slotsFor } = await import('../server/booking.mjs');
  const clinicId = (await pool.query("SELECT clinic_id FROM rows WHERE tbl = 'clinic_settings' AND NOT deleted LIMIT 1")).rows[0].clinic_id;
  const offered = await slotsFor(pool, clinicId);
  const shown = (await publicInfo()).hours?.week ?? [];
  const weekdayOf = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();
  const wed = offered.days.filter((d) => weekdayOf(d.date) === 3).length;
  const thu = offered.days.filter((d) => weekdayOf(d.date) === 4).map((d) => d.slots.map((x) => cairoHm(x.at)));
  const thuOk = thu.length > 0 && thu.every((l) => l[0] === '10:00' && l.at(-1) === '11:40');
  const shownOk = shown[3] === null && shown[4]?.open === '10:00' && shown[4]?.close === '12:00';
  check('hours', 'Working days and hours set by the Admin apply on the other laptop and to online booking',
    defaults.startsWith('17:00 22:00') && !!onServer.v && !!onB.v && closedNote > 0 && thuRows.join(' ') === '10:00 11:00' && wed === 0 && thuOk && shownOk,
    `before: the published hours (${defaults.split(' ').slice(0, 2).join('–')}); Wednesday closed and Thursday 10:00–12:00 on laptop A → server: ${!!onServer.v}; laptop B ${onB.v ? `${Math.round(onB.ms / 1000)} s later` : 'NOT within 15 s'}: Wednesday says closed: ${closedNote > 0}, Thursday rows ${thuRows.join(', ')}; online booking: ${wed} Wednesdays offered, Thursdays ${thu.map((l) => `${l[0]}–${l.at(-1)}`).join(', ') || 'none'}; hours shown on the booking pages: Wednesday ${shown[3] === null ? 'closed' : JSON.stringify(shown[3])}, Thursday ${shown[4] ? `${shown[4].open}–${shown[4].close}` : 'closed'}`);
});

await step('how to use: videos', async () => {
  // The Admin adds a lab video on laptop A: it goes to the server's volume, laptop B keeps a copy and plays it,
  // a phone streams it from the server (with seeking), and an Assistant cannot replace it.
  await A.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
  }, sampleVideo);
  await go(A, '#/how-to');
  await A.win.locator('.section', { hasText: /المعمل|The lab/ }).locator('header .btn').click();
  await A.win.locator('.dialog .btn', { hasText: /اختيار فيديو|Choose video/ }).click();
  await A.win.waitForSelector('.dialog >> text=sample-video.mp4');
  await A.win.locator('.dialog input[type=text]').fill('Running a blood test');
  await A.win.locator('.dialog footer .btn.primary').click();
  await A.win.waitForSelector('.dialog', { state: 'detached', timeout: 15_000 });
  const want = sha(fs.readFileSync(sampleVideo));
  const row = await until(async () => (await pool.query("SELECT id, clinic_id FROM rows WHERE tbl = 'help_videos' AND NOT deleted AND data->>'title' = 'Running a blood test'")).rows[0], 10_000, 200);
  video = row.v;
  const volFile = () => path.join(filesDirNow, 'videos', video.clinic_id, video.id);
  const onVolume = await until(async () => fs.existsSync(volFile()) && sha(fs.readFileSync(volFile())) === want, 20_000, 300);
  const onB = await until(async () => {
    const f = fs.readdirSync(path.join(B.dataDir, 'videos')).find((n) => n.startsWith(video.id) && !n.endsWith('.part'));
    return f && sha(fs.readFileSync(path.join(B.dataDir, 'videos', f))) === want;
  }, 30_000, 500);
  await go(B, '#/how-to');
  const onBPlays = await playAndSeek(B.win.locator('.section', { hasText: /المعمل|The lab/ }).locator('.video-card:not(.builtin) video'));
  await B.win.screenshot({ path: path.join(out, 'B-how-to.png') });

  // A phone: the web app streams the video from the server.
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(SERVER);
  await page.waitForSelector('form button.signin');
  await page.locator('input[type=email]').fill(ADMIN.email);
  await page.locator('input[type=password]').fill(ADMIN.password);
  await page.locator('form button.signin').click();
  await page.waitForSelector('.topbar', { timeout: 30_000 });
  await page.evaluate(() => (location.hash = '#/how-to'));
  const v = page.locator('.section', { hasText: /المعمل|The lab/ }).locator('.video-card:not(.builtin) video');
  await v.waitFor({ timeout: 15_000 });
  const onPhone = await playAndSeek(v);
  // The lab module guide that comes with the app streams from the server's /how-to/ (public, like the app's files).
  const builtinOnPhone = await playAndSeek(page.locator('.video-card.builtin video'));
  await page.screenshot({ path: path.join(out, 'phone-how-to.png') });
  await browser.close();

  // The server directly: ranges for seeking, sign-in required, the Admin alone replaces a video.
  const url = `${SERVER}/api/videos/${video.id}`;
  const part = await fetch(url, { headers: { Authorization: `Bearer ${tokens.admin}`, Range: 'bytes=100-199' } });
  const partBytes = Buffer.from(await part.arrayBuffer());
  const anon = (await fetch(url)).status;
  const desk = (await api('/api/login', { email: 'desk@test.local', password: 'Desk-own-2026', deviceId: 'test-desk-videos' })).body.token;
  const deskPut = (await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${desk}` }, body: Buffer.from('not a video') })).status;
  const deskRow = (await api('/api/sync/push', { changes: [{ tbl: 'help_videos', id: crypto.randomUUID(), op: 'upsert', at: nowIso(), cols: { category: 'APP', title: 'sneaky', file_name: 'x.mp4', status: 'ACTIVE', created_at: nowIso(), updated_at: nowIso() } }] }, desk)).body;
  const stillSame = sha(fs.readFileSync(volFile())) === want;
  const guide = await fetch(`${SERVER}/how-to/lab-module-guide-en.mp4`, { headers: { Range: 'bytes=0-99' } });
  const guideBytes = Buffer.from(await guide.arrayBuffer());
  const sneakyPath = (await fetch(`${SERVER}/how-to/..%2Fpackage.json`)).status;
  check('videos-builtin', '"How to use": the lab module guides that come with the app play on a phone from the clinic server; nothing else is served from there',
    played(builtinOnPhone) && guide.status === 206 && guideBytes.length === 100 && sneakyPath !== 200,
    `phone plays and seeks the guide: ${JSON.stringify(builtinOnPhone)}; byte range → ${guide.status} (${guideBytes.length} bytes); /how-to/../package.json → ${sneakyPath}`);
  check('videos', '"How to use": a video the Admin adds on one laptop plays on the other laptop and on a phone; only the Admin can add or replace one',
    !!onVolume.v && !!onB.v && played(onBPlays) && played(onPhone) && part.status === 206 && partBytes.length === 100 && anon === 401 && deskPut === 403 && deskRow.rejected?.length === 1 && stillSame,
    `on the server volume, same bytes: ${!!onVolume.v}; copy kept on laptop B ${onB.v ? `${Math.round(onB.ms / 1000)} s later` : 'NOT within 30 s'}, plays and seeks there: ${JSON.stringify(onBPlays)}; phone streams it and seeks: ${JSON.stringify(onPhone)}; byte range → ${part.status} (${partBytes.length} bytes); without sign-in → ${anon}; Assistant replacing the file → ${deskPut}, adding a video record → rejected: ${deskRow.rejected?.length === 1}`);
});

let backupRows = 0;
await step('phase4: nightly backup', async () => {
  const r = await api('/api/backup/run', {}, tokens.admin);
  const { s3Get } = await import(path.resolve('server/s3.mjs'));
  const cfg = { endpoint: S3_ENV.BACKUP_S3_ENDPOINT, bucket: S3_ENV.BACKUP_S3_BUCKET, accessKeyId: 'S3RVER', secretAccessKey: 'S3RVER', region: 'us-east-1' };
  const day = r.body.day;
  const offsite = await s3Get(cfg, `db/backup-${day}.json.gz`);
  const zlib = require('node:zlib');
  const data = offsite ? JSON.parse(zlib.gunzipSync(offsite).toString('utf8')) : { rows: [] };
  backupRows = data.rows.length;
  const serverRows = Number((await pool.query('SELECT COUNT(*) n FROM rows')).rows[0].n);
  const fileOff = xray?.id ? await s3Get(cfg, `files/${data.clinics?.[0]?.id}/${xray.id}`) : null;
  const local = fs.readdirSync(path.join(filesDirNow, 'backups')).filter((f) => f.endsWith('.json.gz'));
  const dl = await fetch(`${SERVER}/api/backup/download`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
  const dlRows = dl.ok ? JSON.parse(zlib.gunzipSync(Buffer.from(await dl.arrayBuffer())).toString('utf8')).rows.length : 0;
  const deskDenied = (await api('/api/backup/run', {}, (await api('/api/login', { email: 'desk@test.local', password: 'Desk-own-2026', deviceId: 'test-desk-bk' })).body.token)).status;
  check('backup', 'The nightly backup copies every record off-site (and the files once), keeps one on the volume, and the Admin can download one',
    r.body.ok && r.body.offsite && backupRows === serverRows && !!fileOff && sha(fileOff) === xray?.sha && local.length >= 1 && dlRows === serverRows && deskDenied === 403,
    `backup of ${day}: ${backupRows} of ${serverRows} records in the off-site bucket (signed requests), the X-ray copied too: ${!!fileOff && sha(fileOff) === xray?.sha}; volume copies: ${local.join(', ')}; Admin download holds ${dlRows} records; an Assistant asking for a backup → ${deskDenied}`);
});

await step('phase4: restore', async () => {
  // Work done after the backup, then disaster: the database AND the volume are lost.
  await go(A, '#/owners/new');
  await A.win.getByLabel(/الاسم الكامل|Full name/).fill('After Backup Owner');
  await A.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000077');
  await A.win.locator('.actionbar .btn.primary').click();
  await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'After Backup Owner'")).rowCount === 1, 10_000);
  const before = Number((await pool.query('SELECT COUNT(*) n FROM rows')).rows[0].n);
  await stopServer();
  const name = new URL(DB).pathname.slice(1);
  execFileSync('su', ['postgres', '-c', `psql -qc 'DROP DATABASE ${name} WITH (FORCE)' && psql -qc 'CREATE DATABASE ${name} OWNER clinic'`], { stdio: 'inherit' });
  filesDirNow = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-volume-new-'));
  // A new database and volume on Railway, RESTORE_FROM=latest: the server loads the off-site backup.
  const t0 = Date.now();
  await startServer({ RESTORE_FROM: 'latest' });
  const restored = Number((await pool.query('SELECT COUNT(*) n FROM rows')).rows[0].n);
  const lostOnServer = (await pool.query("SELECT 1 FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'After Backup Owner'")).rowCount === 0;
  // The laptops notice the restore and give back what is newer than the backup.
  await A.win.locator('.sync-badge').click().catch(() => {});
  const back = await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'After Backup Owner'")).rowCount === 1, 60_000, 500);
  const file = await until(async () => {
    const r = await fetch(`${SERVER}/api/files/${xray.id}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
    return r.ok && sha(Buffer.from(await r.arrayBuffer())) === xray.sha;
  }, 20_000, 500);
  const same = await until(async () => {
    await A.win.locator('.sync-badge').click().catch(() => {});
    await B.win.locator('.sync-badge').click().catch(() => {});
    await sleep(800);
    const a = snapshot(A.dataDir);
    const b = snapshot(B.dataDir);
    return Object.keys(a).every((t) => a[t] === b[t]);
  }, 60_000, 1000);
  const login = (await api('/api/login', { ...ADMIN, deviceId: 'after-restore' })).status;
  const stillSignedIn = [A, B].length - ((await A.win.locator('form button.signin').count()) + (await B.win.locator('form button.signin').count()));
  check('restore', 'Restore tested (SCOPE §7.7): a new server is rebuilt from the off-site backup; laptops give back the work done since, and stay signed in',
    restored === backupRows && lostOnServer && !!back.v && !!file.v && !!same.v && login === 200 && stillSignedIn === 2,
    `database and volume replaced by empty ones; server rebuilt from the bucket with ${restored} records (backup had ${backupRows}; ${before} before the disaster) in ${Math.round((Date.now() - t0) / 1000)} s; the owner added after the backup came back from laptop A: ${!!back.v}; the X-ray restored from the bucket: ${!!file.v}; laptops identical again: ${!!same.v}; Admin sign-in → ${login}; laptops still signed in: ${stillSignedIn}/2`);
});

await step('phase7: chat restored', async () => {
  // The restore above rebuilt the server from the backup: the chat (and its files) came back too.
  const n = await chatCount();
  const file = (await pool.query("SELECT id FROM chat_files WHERE name = 'lab-result.pdf'")).rows[0];
  const token = (await api('/api/login', { ...ADMIN, deviceId: 'chat-restore' })).body.token;
  // The files come back from the bucket in the background, a few seconds after the server starts.
  const fileBack = await until(async () => (await fetch(`${SERVER}/api/chat/files/${file?.id}`, { headers: { Authorization: `Bearer ${token}` } })).ok, 15_000, 500);
  check('chat-restore', 'The chat is in the nightly backup: after a restore every message and chat file is back',
    n === chatMessagesBeforeBackup && n > 0 && !!file && !!fileBack.v,
    `chat messages after the restore: ${n} (before the disaster: ${chatMessagesBeforeBackup}); the chat PDF downloads again: ${!!fileBack.v} (${fileBack.ms} ms)`);
});

await step('videos after restore', async () => {
  // Videos are not in the nightly backup: after the volume is lost, the laptops send their copies back.
  // Then the Admin removes the video, and every copy goes.
  const want = sha(fs.readFileSync(sampleVideo));
  const volFile = () => path.join(filesDirNow, 'videos', video.clinic_id, video.id);
  const back = await until(async () => {
    await A.win.locator('.sync-badge').click().catch(() => {});
    return fs.existsSync(volFile()) && sha(fs.readFileSync(volFile())) === want;
  }, 60_000, 1000);
  await go(A, '#/how-to');
  await A.win.locator('.video-card button.ghost').first().click(); // edit
  await A.win.locator('.dialog > footer .btn.danger').first().click(); // Remove
  await A.win.locator('.dialog .dialog footer .btn.danger').click(); // are you sure?
  await A.win.waitForSelector('.dialog', { state: 'detached', timeout: 10_000 });
  const gone = await until(async () => {
    await fetch(`${SERVER}/api/videos`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
    const onB = fs.readdirSync(path.join(B.dataDir, 'videos')).some((n) => n.startsWith(video.id));
    const onA = fs.readdirSync(path.join(A.dataDir, 'videos')).some((n) => n.startsWith(video.id));
    return !fs.existsSync(volFile()) && !onA && !onB;
  }, 30_000, 500);
  check('videos-restore', 'After a restore the laptops give the videos back to the server; a video the Admin removes goes from every device',
    !!back.v && !!gone.v,
    `the video was back on the new volume ${back.v ? `${Math.round(back.ms / 1000)} s after the restore check` : 'NOT within 60 s'}; removed by the Admin → gone from the server and both laptops: ${!!gone.v}`);
});

await step('phase4: phone install', async () => {
  // Chrome's own installability check (what Android uses before offering "Install app").
  const { chromium } = require('playwright');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-phone-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 390, height: 800 }, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(SERVER);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('form button.signin');
  const cdp = await ctx.newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  const errors = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId);
  await page.screenshot({ path: path.join(out, 'phone-sign-in.png') });
  await ctx.close();
  check('install', 'The web app can be installed on an Android phone (SCOPE §7.8): manifest, icons, offline service worker',
    errors.length === 0 && manifest.errors.length === 0 && /"display": "standalone"/.test(manifest.data),
    `Chrome's installability errors: ${errors.length ? errors.join(', ') : 'none'}; manifest errors: ${manifest.errors.length}; ${manifest.url}`);
});

await step('chromebook: installed app', async () => {
  // The web app on a Chromebook (docs/CHROMEBOOK.md): installable with shelf shortcuts, laptop layout,
  // named "Chromebook" in Settings → Devices, Ctrl+K search, one window at a time, and updates from the server.
  const { chromium } = require('playwright');
  // isVisible() answers at once; this waits up to ms for the element to show.
  const shown = (loc, ms) => loc.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-chromebook-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    viewport: { width: 1366, height: 768 },
    userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  });
  const errors = [];
  ctx.on('weberror', (e) => errors.push(String(e.error())));
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(SERVER);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForSelector('form button.signin');

    // Installable, with the Chromebook parts of the manifest.
    const cdp = await ctx.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    const installErrors = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId);
    const m = JSON.parse(manifest.data);
    const manifestOk = installErrors.length === 0 && manifest.errors.length === 0 && !m.orientation && m.shortcuts?.length === 4 &&
      JSON.stringify(m.launch_handler).includes('focus-existing') && m.screenshots?.some((s) => s.form_factor === 'wide');
    let wideShot = 0;
    for (const s of m.screenshots ?? []) wideShot += (await page.request.get(`${SERVER}${s.src}`)).ok() ? 1 : 0;

    // Sign in: laptop layout (sidebar, no phone bottom bar); the server lists it as a Chromebook.
    await page.locator('input[type=email]').fill(ADMIN.email);
    await page.locator('input[type=password]').fill(ADMIN.password);
    await page.locator('form button.signin').click();
    await page.waitForSelector('.topbar', { timeout: 30_000 });
    const layout = { side: await page.locator('aside.side').isVisible(), bottom: await page.locator('nav.bottom-nav').isVisible() };
    const named = (await pool.query("SELECT COUNT(*) n FROM sessions WHERE device_name = 'Chromebook'")).rows[0].n > 0;
    await page.locator('.account-btn').click();
    if (await page.locator('.account .language', { hasText: 'English' }).count()) await page.locator('.account .language').click();
    await page.keyboard.press('Escape');

    // The install banner speaks of the Chromebook and uses Chrome's own install prompt.
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt');
      e.prompt = async () => void (window.__prompted = true);
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    const banner = await page.locator('.install-banner').innerText({ timeout: 3000 }).catch(() => '');
    await page.locator('.install-banner .btn.primary').click().catch(() => {});
    const prompted = await page.evaluate(() => window.__prompted === true);
    const bannerGone = (await page.locator('.install-banner').count()) === 0;

    // Ctrl+K puts the cursor in the top bar's search on every screen.
    await page.evaluate(() => (location.hash = '#/appointments'));
    await sleep(400);
    await page.keyboard.press('Control+k');
    await sleep(400);
    const searchFocused = await page.evaluate(() => location.hash === '#/appointments' && !!document.activeElement?.closest('.omni'));

    // Settings → Updates → This device (web app).
    await page.evaluate(() => (location.hash = '#/settings?tab=updates'));
    const deviceText = await page.locator('.this-device').innerText({ timeout: 5000 }).catch(() => '');
    await page.screenshot({ path: path.join(out, 'chromebook-settings-device.png') });

    // One window at a time: an owner saved in the app window, then a browser tab opened at once and "Use it here".
    const name = `Chromebook Owner ${Date.now() % 100000}`;
    await page.evaluate(() => (location.hash = '#/owners/new'));
    await page.getByLabel('Full name').fill(name);
    await page.getByLabel('Phone', { exact: true }).fill(`01${String(Date.now()).slice(-9)}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForURL(/#\/owners\/[0-9a-f-]{36}/, { timeout: 5000 });
    const tab = await ctx.newPage();
    await tab.goto(SERVER);
    const blocked = await shown(tab.locator('.open-elsewhere'), 10_000);
    await tab.locator('.open-elsewhere .btn.primary').click();
    await tab.waitForSelector('.topbar', { timeout: 15_000 });
    const firstStepsAside = await shown(page.locator('.open-elsewhere'), 10_000);
    await tab.evaluate(() => (location.hash = '#/owners'));
    await tab.locator('.main .searchbox input').fill(name.split(' ').pop());
    const carried = await shown(tab.getByText(name).first(), 5000);
    const onServer = await until(async () => (await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'owners' AND data->>'full_name' = $1", [name])).rows[0].n > 0, 20_000);
    await tab.screenshot({ path: path.join(out, 'chromebook-took-over.png') });
    await page.screenshot({ path: path.join(out, 'chromebook-open-elsewhere.png') });

    // A new version deployed while the app is open: it offers to reload, and the reload brings it in.
    await tab.route('**/version.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ build: 'next-deploy' }) }));
    await tab.evaluate(() => (location.hash = '#/settings?tab=updates'));
    await tab.locator('.this-device button', { hasText: 'Check for updates now' }).click();
    const offered = await shown(tab.locator('.update-banner'), 5000);
    await tab.unroute('**/version.json');
    await Promise.all([tab.waitForEvent('load', { timeout: 15_000 }), tab.locator('.update-banner .btn.primary').click()]);
    await tab.waitForSelector('.this-device', { timeout: 15_000 }); // reloaded, still signed in, on the same screen
    await sleep(800);
    const afterReload = (await tab.locator('.update-banner').count()) === 0;
    await tab.evaluate(() => (location.hash = '#/'));
    await sleep(500);
    await tab.screenshot({ path: path.join(out, 'chromebook-dashboard.png') });
    check('chromebook-install', 'Chromebook: the web app installs as an app (own window, shelf shortcuts, one window, store pictures)',
      manifestOk && wideShot === (m.screenshots?.length ?? -1),
      `installability errors: ${installErrors.join(', ') || 'none'}; orientation lock: ${m.orientation ?? 'none'}; shortcuts: ${(m.shortcuts ?? []).map((s) => s.short_name).join(', ')}; launch: ${JSON.stringify(m.launch_handler)}; screenshots served: ${wideShot}/${m.screenshots?.length ?? 0}`);
    check('chromebook-use', 'Chromebook: laptop layout, named as a Chromebook, install banner, Ctrl+K search, This device in Settings',
      layout.side && !layout.bottom && named && /Chromebook/.test(banner) && prompted && bannerGone && searchFocused && /Chromebook/.test(deviceText),
      `sidebar: ${layout.side}, phone bar: ${layout.bottom}; server device name Chromebook: ${named}; banner: "${banner.split('\n')[0]}", Chrome prompt shown: ${prompted}; Ctrl+K → search: ${searchFocused}; This device: "${deviceText.split('\n').slice(0, 3).join(' / ')}"`);
    check('chromebook-one-window', 'Chromebook: a second window waits; "Use it here" moves the clinic over with nothing lost',
      blocked && firstStepsAside && carried && !!onServer.v,
      `second tab blocked: ${blocked}; first window stepped aside: ${firstStepsAside}; owner saved just before is in the new window: ${carried}; and on the server: ${!!onServer.v}`);
    check('chromebook-update', 'Chromebook: a new deploy is offered while the app is open, and Reload brings it in',
      offered && afterReload && errors.length === 0,
      `update offered: ${offered}; banner gone after reload: ${afterReload}; page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
  } finally {
    await ctx.close(); // also when a step above fails, or the open browser keeps the test running
  }
});

await step('phase2: sign in while offline', async () => {
  // The Admin signs in on laptop A while the internet is down, works, and the app signs in to the server by itself later.
  await stopServer();
  await signOut(A);
  const way = await signIn(A, ADMIN.email, ADMIN.password);
  await go(A, '#/owners/new');
  await A.win.getByLabel(/الاسم الكامل|Full name/).fill('Signed In Offline');
  await A.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000009');
  await A.win.locator('.actionbar .btn.primary').click();
  await sleep(800);
  const badgeOffline = (await A.win.locator('.sync-badge').innerText()).trim();
  await startServer();
  const r = await until(async () => (await pool.query("SELECT 1 FROM rows WHERE tbl = 'owners' AND data->>'full_name' = 'Signed In Offline'")).rowCount === 1, 60_000, 500);
  const synced = await until(async () => (await A.win.locator('.sync-badge.synced').count()) > 0, 20_000, 300);
  check('offline-signin', 'Signing in with no internet works; the app signs in to the server by itself when it is back and sends the work',
    way === 'in' && !!r.v && !!synced.v,
    `signed in offline (badge: "${badgeOffline}"); the new owner reached the server ${r.v ? `${Math.round(r.ms / 1000)} s after it came back` : 'NOT within 60 s'}; laptop A synced again: ${!!synced.v}`);
});

await step('offline then back', async () => {
  await stopServer();
  await go(A, '#/owners/new');
  await A.win.getByLabel(/الاسم الكامل|Full name/).fill('Offline Owner');
  await A.win.getByLabel(/^\s*(الهاتف|Phone)\s*$/).fill('01090000003');
  await A.win.locator('.actionbar .btn.primary').click();
  await sleep(1500);
  const waiting = await A.win.locator('.sync-badge').innerText();
  await A.win.screenshot({ path: path.join(out, 'A-offline-waiting.png') });
  await startServer();
  const r = await until(async () => (await ownersOn(B, 'Offline Owner')) === 1, 45_000, 500);
  check('offline', 'A change made with the server unreachable syncs when it comes back', !!r.v, `while offline laptop A showed "${waiting.trim()}"; laptop B received the owner ${r.v ? `${Math.round(r.ms / 1000)} s after the server came back` : 'NOT within 45 s'}`);
});

await step('restart keeps sync', async () => {
  await A.app.close();
  const A2 = await electron.launch({ executablePath: require('electron'), args: ['.', '--no-sandbox'], env: { ...process.env, SEED_DEMO: '0', CLINIC_DATA_DIR: A.dataDir, CLINIC_EXPORT_DIR: A.dataDir } });
  const win = await A2.firstWindow();
  // A linked laptop stays signed in (so it can notify from the tray after a restart, e.g. at Windows start-up).
  await win.waitForSelector('.topbar', { timeout: 20_000 });
  const who = (await win.locator('.account .who b').innerText()).trim();
  const synced = await until(async () => (await win.locator('.sync-badge.synced').count()) > 0, 20_000);
  await win.evaluate(() => (location.hash = '#/owners'));
  await sleep(500);
  const n = await win.locator('tbody tr.link').count();
  await win.locator('.account-btn').click();
  await win.locator('.account .logout').click();
  await win.waitForSelector('form');
  const host = await win.locator('.server-line b.ltr').innerText();
  check('restart', 'After restarting, the laptop is still signed in to its clinic server and keeps everyone’s records', host.includes('127.0.0.1') && n >= 8 && !!synced.v && who.length > 0,
    `signed in again automatically as ${who}, ${synced.v ? 'synced' : 'not synced'}; owners: ${n}; after Sign out the sign-in screen shows server ${host}`);
  await A2.close();
});

await step('server older than the app', async () => {
  // Railway still running an older version (it deployed from another branch): the server does not know the drugs
  // table yet. A drug saved on a laptop must stay there (and wait), not vanish when the server refuses it.
  const oldDir = path.resolve('.sync-test-old-server');
  fs.rmSync(oldDir, { recursive: true, force: true });
  fs.cpSync('server', oldDir, { recursive: true });
  const tf = path.join(oldDir, 'tables.mjs');
  fs.writeFileSync(tf, fs.readFileSync(tf, 'utf8').replace("'drugs', ", ''));
  await stopServer();
  await startServer({}, path.join(oldDir, 'index.mjs'));
  const C = await launch('C', { demo: false });
  try {
    await connect(C);
    await signIn(C, ADMIN.email, ADMIN.password);
    await until(async () => (await C.win.locator('.sync-badge.synced').count()) > 0, 20_000);
    await go(C, '#/stock/drugs');
    await C.win.locator('.btn.primary', { hasText: /Add|إضافة/ }).first().click();
    await C.win.locator('.dialog input[type=text]').first().fill('Server-behind drug');
    await C.win.locator('.dialog input[type=number]').nth(0).fill('2');
    await C.win.locator('.dialog input[type=number]').nth(1).fill('50');
    await C.win.locator('.dialog .btn.primary').click();
    await C.win.locator('.sync-badge').click();
    const told = await until(async () => (await C.win.locator('.sync-badge').innerText()).match(/update|تحديث/), 15_000, 300);
    const kept = await C.win.locator('table.t tbody tr', { hasText: 'Server-behind drug' }).count();
    // Railway updated: the current server comes back, and the waiting drug goes up.
    await stopServer();
    await startServer();
    await C.win.locator('.sync-badge').click();
    const up = await until(async () => (await pool.query("SELECT COUNT(*) n FROM rows WHERE tbl = 'drugs' AND data->>'name' = 'Server-behind drug' AND NOT deleted")).rows[0].n === '1', 20_000, 500);
    check('server-behind', 'A server older than the app does not make new records vanish: they wait on the laptop and go up once the server is updated',
      !!told.v && kept === 1 && !!up.v,
      `badge on the old server: "${told.v ? told.v[0] : 'no notice'}"; drug still on the laptop: ${kept === 1}; reached the updated server: ${!!up.v}`);
  } finally {
    await C.app.close().catch(() => {});
    fs.rmSync(oldDir, { recursive: true, force: true });
  }
});

await step('admin password recovery', async () => {
  // The Admin lost their password: ADMIN_RESET_PASSWORD in Railway, restart.
  const RESET = 'Recovery-2026x';
  await stopServer();
  await startServer({ ADMIN_RESET_PASSWORD: RESET });
  const oldPw = (await api('/api/login', { ...ADMIN, deviceId: 'rec-1' })).status;
  const oldSession = (await api('/api/notifications', null, tokens.admin)).status;
  const withReset = await api('/api/login', { email: `  ${ADMIN.email.toUpperCase()} `, password: RESET, deviceId: 'rec-1' });
  // The Admin chooses a new password (what the app does on the "Choose your password" screen).
  const bcrypt = require('bcryptjs');
  const at = nowIso();
  const own = (await api('/api/sync/push', { changes: [{ tbl: 'users', id: withReset.body.user.id, op: 'upsert', at, cols: { password_hash: bcrypt.hashSync('Admin-own-2026', 10), must_change_password: 0, updated_at: at } }] }, withReset.body.token)).body;
  // A later restart with the variable still set must not reset it again.
  await stopServer();
  await startServer({ ADMIN_RESET_PASSWORD: RESET });
  const after = (await api('/api/login', { email: ADMIN.email, password: 'Admin-own-2026', deviceId: 'rec-2' })).status;
  const resetAgain = (await api('/api/login', { email: ADMIN.email, password: RESET, deviceId: 'rec-2' })).status;
  check('admin-recovery', 'A lost Admin password can be reset once from Railway; the Admin must then choose a new one',
    oldPw === 401 && oldSession === 401 && withReset.status === 200 && Number(withReset.body.user?.must_change_password) === 1 && own.rejected?.length === 0 && after === 200 && resetAgain === 401,
    `old password → ${oldPw}, old sessions signed out (${oldSession}); reset password (email typed in capitals with spaces) → ${withReset.status}, must choose a new one: ${withReset.body.user?.must_change_password}; new password after another restart → ${after}; reset password used again → ${resetAgain}`);
});

await B.app.close().catch(() => {});
await stopServer().catch(() => {});
pushService.close();
waService.close();
await s3.close().catch(() => {});
await pool.end();

const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(out, 'sync-test.json'), JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(out, 'SYNC-TEST.md'), ['# Cloud sync end-to-end test (Phases 1–6)', '', `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`scripts/sync-test.mjs\`: local Postgres 16, the clinic server, two desktop apps, a fake push service for a phone, a Chromebook; plus the staff chat and voice calls. ${results.length - failed.length}/${results.length} passed.`, '', '| Check | Result | Evidence |', '|---|---|---|', ...results.map((r) => `| ${r.criterion} | ${r.pass ? 'Pass' : '**Fail**'} | ${String(r.evidence).replace(/\|/g, '\\|')} |`), ''].join('\n'));
console.log(`\n${results.length - failed.length}/${results.length} passed → ${out}`);
process.exitCode = failed.length ? 1 : 0;
