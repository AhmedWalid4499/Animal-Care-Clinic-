// Acceptance checks from SCOPE.md §4 "done when" and §7, run against the built desktop app.
// Usage: npm run build && xvfb-run -a node scripts/acceptance.mjs [outDir]
// Writes <outDir>/acceptance.json, <outDir>/ACCEPTANCE.md, PDFs and screenshots. Exit code 1 if any check fails.
//
// What it does, in order:
//  1. fresh install with demo data, then 500 pets / 2,000 visits / vaccinations / invoices added straight into the
//     SQLite file (sql.js in Node) to reach the "500 pets" size from screen 1
//  2. dashboard load time and quick-search latency at that size
//  3. one-click Excel export and CSV zip: one sheet/file per table, row counts equal the database
//  4. backup file → change data → restore → the change is gone and counts equal the backup
//  5. import of a generated owners/pets sheet: created + merged + skipped rows add up to the sheet's row count
//  6. A5 receipt and pet summary rendered to PDF: one A5 page each; blank clinical report (with the pet's details and
//     fully blank): two pages each on A5 and on A4
//  7. Arabic RTL pass over every screen at laptop and phone width: dir=rtl and no sideways scrolling
//  8. relaunch: data persisted and the daily backup copy exists
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { _electron: electron } = require('playwright');
const initSqlJs = require('sql.js/dist/sql-asm.js');
const XLSX = require('xlsx');
const { unzipSync, strFromU8 } = require('fflate');

const out = path.resolve(process.argv[2] || 'acceptance-out');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'rtl'), { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-acc-data-'));
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-acc-export-'));
const dbFile = path.join(dataDir, 'clinic.sqlite');
const TABLES = ['clinic_settings', 'users', 'owners', 'pets', 'visits', 'prescriptions', 'vaccine_types', 'vaccinations', 'appointments', 'attachments', 'price_items', 'invoices', 'invoice_items', 'payments', 'drugs', 'treatment_templates', 'stock_moves', 'expenses', 'lab_results', 'consents', 'admissions', 'care_tasks', 'test_requests', 'found_reports', 'pet_chart_marks', 'package_types', 'pet_packages', 'package_uses', 'suppliers', 'purchases', 'purchase_items', 'supplier_payments', 'wa_messages', 'help_videos', 'audit_log'];
const SQL = await initSqlJs();
// The schema version a fresh or upgraded database must reach (src/db/schema.ts).
const CURRENT_SCHEMA = fs.readFileSync('src/db/schema.ts', 'utf8').match(/SCHEMA_VERSION = (\d+)/)[1];

const results = [];
function check(id, criterion, pass, evidence) {
  results.push({ id, criterion, pass: !!pass, evidence });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${criterion} — ${evidence}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openDbFile(file = dbFile) {
  return new SQL.Database(fs.readFileSync(file));
}
/** Row counts per table; closes the database (sql.js copies are held in a fixed amount of memory, so close each one). */
function counts(db) {
  try {
    return Object.fromEntries(TABLES.map((t) => [t, db.exec(`SELECT COUNT(*) FROM ${t}`)[0].values[0][0]]));
  } finally {
    db.close();
  }
}
/** One query on a fresh copy of the database file, closed straight after. */
function execOnce(sql, file = dbFile) {
  const db = openDbFile(file);
  try {
    return db.exec(sql);
  } finally {
    db.close();
  }
}
async function waitForFile(dir, re, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = fs.readdirSync(dir).find((n) => re.test(n));
    if (f) {
      await sleep(300);
      return path.join(dir, f);
    }
    await sleep(150);
  }
  throw new Error(`no file matching ${re} in ${dir}`);
}

async function launch({ demo = false } = {}) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', '--no-sandbox'],
    env: { ...process.env, SEED_DEMO: demo ? '1' : '0', CLINIC_DATA_DIR: dataDir, CLINIC_EXPORT_DIR: exportDir },
  });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1366, height: 860 });
  win.on('pageerror', (e) => check('runtime', 'No uncaught errors in the UI', false, String(e)));
  await win.waitForSelector('form');
  return { app, win };
}
/** Sign in as the vet; returns ms from pressing "Sign in" to the dashboard lists being on screen. */
async function signIn(win, email = 'waleed@clinic.local', password = 'vet12345') {
  await win.locator('input[type=email]').fill(email);
  await win.locator('input[type=password]').fill(password);
  return win.evaluate(
    () =>
      new Promise((res) => {
        const t0 = performance.now();
        document.querySelector('form button.primary').click();
        const tick = () => (document.querySelector('.dash') && document.querySelectorAll('.section .list li').length >= 2 ? res(performance.now() - t0) : requestAnimationFrame(tick));
        tick();
      }),
  );
}
async function go(win, hash) {
  await win.evaluate((h) => (location.hash = h), hash);
  await sleep(250);
}
async function flushWait() {
  await sleep(900); // DB writes are debounced 250 ms, then written atomically
}

// ------------------------------------------------------------------ 1. fresh install + 500 pets
let { app, win } = await launch({ demo: true });
await signIn(win);
await flushWait();
await app.close();

{
  const db = openDbFile();
  const vetId = db.exec("SELECT id FROM users WHERE role='ADMIN'")[0].values[0][0];
  const vt = db.exec('SELECT id, interval_days, species FROM vaccine_types')[0].values;
  const first = ['Mohamed', 'Ahmed', 'Mona', 'Sara', 'Omar', 'Hoda', 'Karim', 'Nour', 'Youssef', 'Laila', 'محمد', 'أحمد', 'منى', 'سارة', 'عمر', 'هدى', 'كريم', 'نور', 'يوسف', 'ليلى'];
  const last = ['Hassan', 'Adel', 'Farouk', 'Ibrahim', 'Mahmoud', 'Saeed', 'حسن', 'عادل', 'فاروق', 'إبراهيم', 'محمود', 'سعيد'];
  const petNames = ['Luna', 'Max', 'Bella', 'Rocky', 'Simba', 'Coco', 'Milo', 'Lucy', 'مشمش', 'بندق', 'لولو', 'سمسم', 'فلفل', 'زيتون'];
  const species = ['DOG', 'CAT', 'CAT', 'DOG', 'BIRD', 'RABBIT'];
  const iso = (daysAgo, h = 11) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    d.setHours(h, 0, 0, 0);
    return d.toISOString();
  };
  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  let seq = 0;
  const id = () => `bulk-${String(++seq).padStart(6, '0')}-0000-0000-0000-000000000000`;
  const existingPets = db.exec('SELECT COUNT(*) FROM pets')[0].values[0][0];
  const owners = [];
  db.run('BEGIN');
  for (let i = 0; i < 300; i++) {
    const oid = id();
    owners.push(oid);
    db.run('INSERT INTO owners (id, full_name, phone, whatsapp) VALUES (?,?,?,?)', [oid, `${first[i % first.length]} ${last[(i * 7) % last.length]} ${i}`, `011${String(10000000 + i * 37).padStart(8, '0')}`, null]);
  }
  for (let i = 0; i < 500 - existingPets; i++) {
    const pid = id();
    const sp = species[i % species.length];
    db.run('INSERT INTO pets (id, owner_id, name, species, sex, date_of_birth) VALUES (?,?,?,?,?,?)', [pid, owners[i % owners.length], `${petNames[i % petNames.length]} ${i}`, sp, i % 2 ? 'MALE' : 'FEMALE', day(-400 - i)]);
    for (let v = 0; v < 4; v++) {
      const vid = id();
      db.run('INSERT INTO visits (id, pet_id, vet_id, visited_at, type, weight_kg, diagnosis) VALUES (?,?,?,?,?,?,?)', [vid, pid, vetId, iso(30 + v * 90 + (i % 30)), v === 1 ? 'VACCINATION' : 'CHECKUP', 3 + (i % 30) + v * 0.2, 'Routine']);
      if (v === 1) {
        const t = vt.find((x) => x[2].split(',').includes(sp)) ?? vt[0];
        // spread next-due over −20…+70 days so ~1 in 4 fall into the 7-day window
        db.run('INSERT INTO vaccinations (id, pet_id, visit_id, vaccine_type_id, administered_at, next_due_at) VALUES (?,?,?,?,?,?)', [id(), pid, vid, t[0], day(-200), day(-20 + (i % 90))]);
      }
    }
    if (i % 2 === 0) {
      const inv = id();
      db.run("INSERT INTO invoices (id, owner_id, pet_id, number, issued_at, subtotal, discount, total, status, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)", [inv, owners[i % owners.length], pid, `INV-BULK-${String(i).padStart(4, '0')}`, iso(i % 200), 45000, 0, 45000, i % 4 ? 'PAID' : 'UNPAID', vetId]);
      db.run('INSERT INTO invoice_items (id, invoice_id, description, qty, unit_price, line_total) VALUES (?,?,?,?,?,?)', [id(), inv, 'Consultation', 1, 45000, 45000]);
      if (i % 4) db.run("INSERT INTO payments (id, invoice_id, amount, method, paid_at) VALUES (?,?,?,?,?)", [id(), inv, 45000, 'CASH', iso(i % 200)]);
    }
    if (i < 20) db.run("INSERT INTO appointments (id, pet_id, owner_id, scheduled_at, type, status) VALUES (?,?,?,?,?,?)", [id(), pid, owners[i % owners.length], iso(0, 9 + (i % 12)), 'CHECKUP', 'SCHEDULED']);
  }
  db.run('COMMIT');
  fs.writeFileSync(dbFile, Buffer.from(db.export()));
  db.close();
  const c = counts(openDbFile());
  check('size', 'Test database at the scope size (screen 1: 500 pets)', c.pets === 500, `${c.pets} pets, ${c.owners} owners, ${c.visits} visits, ${c.vaccinations} vaccinations, ${c.invoices} invoices, ${c.appointments} appointments`);
}

// ------------------------------------------------------------------ 2. speed at 500 pets
({ app, win } = await launch());
await win.getByRole('button', { name: 'English' }).click();
const loginMs = await signIn(win);
const navMs = [];
for (let i = 0; i < 3; i++) {
  await go(win, '#/owners');
  navMs.push(
    await win.evaluate(
      () =>
        new Promise((res) => {
          const t0 = performance.now();
          location.hash = '#/';
          const tick = () => (document.querySelectorAll('.section .list li').length >= 2 && document.querySelector('.dash') ? res(performance.now() - t0) : requestAnimationFrame(tick));
          tick();
        }),
    ),
  );
}
const dueRows = await win.locator('.section').nth(1).locator('.list li').count();
check('S1-load', 'Dashboard loads in under 1 s with 500 pets', Math.max(loginMs, ...navMs) < 1000, `sign-in → dashboard ${Math.round(loginMs)} ms (includes password check); dashboard re-open ${navMs.map((m) => Math.round(m)).join(' / ')} ms; ${dueRows} due-vaccination rows on screen`);

const searchMs = [];
for (const q of ['Moh', 'Lun', '011', 'مشم']) {
  searchMs.push(
    await win.evaluate(
      (q) =>
        new Promise((res) => {
          const input = document.querySelector('.omni input');
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          set.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          for (let k = 1; k < 3; k++) {
            set.call(input, q.slice(0, k));
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const t0 = performance.now();
          set.call(input, q); // 3rd keystroke
          input.dispatchEvent(new Event('input', { bubbles: true }));
          const tick = () => {
            const hits = document.querySelectorAll('.omni-results .hit').length;
            hits > 0 ? res({ q, ms: performance.now() - t0, hits }) : performance.now() - t0 > 3000 ? res({ q, ms: Infinity, hits: 0 }) : requestAnimationFrame(tick);
          };
          tick();
        }),
      q,
    ),
  );
}
check('S1-search', 'Quick search returns on the 3rd keystroke', searchMs.every((s) => s.ms < 300 && s.hits > 0), searchMs.map((s) => `"${s.q}" ${Math.round(s.ms)} ms, ${s.hits} hits`).join('; '));

// ------------------------------------------------------------------ 3. one-click export
await go(win, '#/settings?tab=data');
const before = fs.readdirSync(exportDir).length;
await win.getByRole('button', { name: /Export all data \(Excel\)/ }).click();
const xlsxFile = await waitForFile(exportDir, /^clinic-export-.*\.xlsx$/);
await flushWait();
{
  const c = counts(openDbFile());
  const wb = XLSX.read(fs.readFileSync(xlsxFile));
  const mismatches = TABLES.filter((t) => {
    const ws = wb.Sheets[t];
    if (!ws) return true;
    const n = ws.A1?.v === '(empty)' ? 0 : XLSX.utils.sheet_to_json(ws).length; // empty tables are written as a single "(empty)" cell
    return n !== c[t];
  });
  check('S8-export-xlsx', 'Excel export in one click: one sheet per table, every row', fs.readdirSync(exportDir).length === before + 1 && mismatches.length === 0 && wb.SheetNames.length === TABLES.length,
    `${path.basename(xlsxFile)} written with no dialog; ${wb.SheetNames.length} sheets; ${mismatches.length ? `count mismatch: ${mismatches.join(', ')}` : `row counts match the database for all ${TABLES.length} tables`}`);
  await win.getByRole('button', { name: /Export as CSV/ }).click();
  const zipFile = await waitForFile(exportDir, /-csv\.zip$/);
  const files = unzipSync(new Uint8Array(fs.readFileSync(zipFile)));
  const bad = TABLES.filter((t) => {
    const f = files[`${t}.csv`];
    if (!f) return true;
    const text = strFromU8(f).replace(/^﻿/, '');
    const n = text.trim() ? XLSX.utils.sheet_to_json(XLSX.read(text, { type: 'string' }).Sheets.Sheet1).length : 0;
    return n !== c[t];
  });
  check('S7.6-export-csv', 'CSV export in one click: one file per table', Object.keys(files).length === TABLES.length && bad.length === 0, `${path.basename(zipFile)} holds ${Object.keys(files).length} CSV files; ${bad.length ? `mismatch: ${bad.join(', ')}` : 'row counts match'}`);
}
await win.screenshot({ path: path.join(out, 'settings-export-saved.png') });

// ------------------------------------------------------------------ 4. backup → change → restore
await win.getByRole('button', { name: /Save backup file/ }).click();
const backupFile = await waitForFile(exportDir, /^clinic-backup-.*\.sqlite$/);
const backupCounts = counts(openDbFile(backupFile));
await go(win, '#/owners/new');
await win.getByLabel('Full name').fill('Restore Test Owner');
await win.getByLabel('Phone', { exact: true }).fill('01099990000');
await win.getByRole('button', { name: 'Save', exact: true }).click();
await win.waitForSelector('text=Restore Test Owner');
await flushWait();
const afterChange = counts(openDbFile());
await app.evaluate(({ dialog }, f) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
}, backupFile);
await go(win, '#/settings?tab=data');
await win.getByRole('button', { name: /Restore from backup/ }).click();
await win.locator('.dialog').getByRole('button', { name: 'Confirm' }).click();
await win.waitForSelector('text=Backup restored');
await flushWait();
const afterRestore = counts(openDbFile());
await go(win, '#/owners');
await win.locator('.main .searchbox input').fill('Restore Test');
await sleep(300);
const stillThere = await win.locator('tbody tr.link').count();
check('S7.7-restore', 'Backup restore tested once', afterChange.owners === backupCounts.owners + 1 && afterRestore.owners === backupCounts.owners && afterRestore.pets === backupCounts.pets && stillThere === 0,
  `owners: backup ${backupCounts.owners} → after adding one ${afterChange.owners} → after restore ${afterRestore.owners}; the added owner is gone from the list`);

// ------------------------------------------------------------------ 5. import sheet
await go(win, '#/settings?tab=data');
await win.getByRole('button', { name: 'Download template' }).click();
const templateFile = await waitForFile(exportDir, /owners-pets-TEMPLATE\.xlsx$/);
const header = XLSX.utils.sheet_to_json(XLSX.read(fs.readFileSync(templateFile)).Sheets['owners-pets'], { header: 1 })[0];
const documented = [...fs.readFileSync('import/TEMPLATE.md', 'utf8').matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
check('S4-template', 'Spreadsheet template matches import/TEMPLATE.md', JSON.stringify(header) === JSON.stringify(documented), `${header.length} columns`);
{
  const rows = [];
  const expect = { newOwners: 0, pets: 0, skipped: 0 };
  for (let i = 0; i < 40; i++) {
    // 40 new owners, 30 of them with 2 pets (60 rows), 10 with none (10 rows)
    const o = { owner_full_name: `Import Owner ${i}`, owner_phone: `0128${String(1000000 + i).padStart(7, '0')}`, owner_address: 'Giza' };
    expect.newOwners++;
    if (i < 30) {
      rows.push({ ...o, pet_name: `Imported ${i}a`, species: i % 2 ? 'CAT' : 'كلب', sex: 'F', date_of_birth: '14/05/2022', is_neutered: 'yes', eye_color: ['BLUE', 'dark brown', 'أخضر'][i % 3] });
      rows.push({ ...o, pet_name: `Imported ${i}b`, species: i === 28 ? 'هامستر' : i === 29 ? 'turtle' : 'DOG', breed: 'Baladi', microchip_no: `9900000${String(i).padStart(5, '0')}` });
      expect.pets += 2;
    } else rows.push(o);
  }
  rows.push({ owner_full_name: 'Mona Hassan', owner_phone: '010 1234 5678', pet_name: 'Tiger', species: 'CAT', eye_color: 'purple' }); // merges into the demo owner; unknown eye colour → imported, noted, left empty
  expect.pets++;
  rows.push({ owner_full_name: 'Duplicate Chip', owner_phone: '01287777777', pet_name: 'Twin', species: 'DOG', microchip_no: '990000000001' }); // chip already used above → skipped (owner still created)
  expect.newOwners++;
  expect.skipped++;
  rows.push({ owner_full_name: '', owner_phone: '', pet_name: 'Nobody' }); // no owner → skipped
  expect.skipped++;
  const sheetFile = path.join(out, 'import-test.xlsx');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, { header: documented }), 'owners-pets');
  XLSX.writeFile(wb, sheetFile);
  const pre = counts(openDbFile());
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, sheetFile);
  await win.getByRole('button', { name: /Import owners & pets sheet/ }).click();
  await win.waitForSelector('pre.note');
  const message = (await win.locator('pre.note').innerText()).split('\n')[0];
  await flushWait();
  const post = counts(openDbFile());
  const owners = post.owners - pre.owners;
  const pets = post.pets - pre.pets;
  const ownerOnly = 10;
  const accounted = pets + ownerOnly + expect.skipped;
  check('S7.9-import', 'Imported data matches the spreadsheet row count', owners === expect.newOwners && pets === expect.pets && accounted === rows.length,
    `${rows.length} sheet rows = ${pets} pets + ${ownerOnly} owner-only rows + ${expect.skipped} skipped rows (reported by row number); ${owners} new owners, 1 row merged into an existing owner by phone. App said: "${message}"`);
  // Eye colour column (Dental & Vision change request): codes, English and Arabic words are read; an unknown one is noted.
  {
    const db = openDbFile();
    const eyes = Object.fromEntries(db.exec("SELECT COALESCE(eye_color, '-'), COUNT(*) FROM pets WHERE name LIKE 'Imported %a' GROUP BY 1")[0].values);
    const tiger = db.exec("SELECT eye_color FROM pets WHERE name = 'Tiger'")[0].values[0][0];
    const full = await win.locator('pre.note').innerText();
    const noted = /eye colour "purple" not recognised/.test(full);
    const sp = db.exec("SELECT name, species FROM pets WHERE name IN ('Imported 28b', 'Imported 29b') ORDER BY name")[0].values.map((r) => r.join('=')).join(', ');
    check('S7.9-species', 'Import reads the new species Hamster and Turtle (English or Arabic)', sp === 'Imported 28b=HAMSTER, Imported 29b=TURTLE', sp);
    check('S7.9-eye', 'Import reads the eye colour (code, English or Arabic) and notes one it does not know', eyes.BLUE === 10 && eyes.DARK_BROWN === 10 && eyes.GREEN === 10 && tiger === null && noted,
      `imported eye colours ${JSON.stringify(eyes)}; "purple" left empty: ${tiger === null}, listed after the import: ${noted}`);
  }
  await win.screenshot({ path: path.join(out, 'settings-import-result.png') });
}

// ------------------------------------------------------------------ 6. A5 PDFs
async function pdfOf(hash, name, size = 'A5', sel) {
  await go(win, hash);
  await win.waitForSelector(sel ?? (size === 'A4' ? '.sheet.a4' : '.sheet.a5'));
  await sleep(400);
  const b64 = await app.evaluate(async ({ BrowserWindow }, pageSize) => {
    const w = BrowserWindow.getAllWindows()[0];
    const pdf = await w.webContents.printToPDF({ pageSize, printBackground: true, preferCSSPageSize: true });
    return pdf.toString('base64');
  }, size);
  const buf = Buffer.from(b64, 'base64');
  fs.writeFileSync(path.join(out, name), buf);
  const text = buf.toString('latin1');
  const pages = (text.match(/\/Type\s*\/Page(?!s)/g) || []).length;
  const box = text.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  const a5 = box && Math.abs(Number(box[1]) - 419.5) < 3 && Math.abs(Number(box[2]) - 595.3) < 3;
  const a4 = box && Math.abs(Number(box[1]) - 595.3) < 3 && Math.abs(Number(box[2]) - 841.9) < 3;
  const a4land = box && Math.abs(Number(box[1]) - 841.9) < 3 && Math.abs(Number(box[2]) - 595.3) < 3;
  return { pages, a5, a4, a4land, size: box ? `${Math.round(box[1])}×${Math.round(box[2])} pt` : 'unknown' };
}
{
  const db = openDbFile();
  const inv = db.exec("SELECT i.id FROM invoices i WHERE EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id = i.id) AND i.status = 'PARTIAL' LIMIT 1")[0]?.values[0][0]
    ?? db.exec('SELECT id FROM invoices LIMIT 1')[0].values[0][0];
  const pet = db.exec("SELECT id FROM pets WHERE name = 'Luna'")[0].values[0][0];
  const r = await pdfOf(`#/invoices/${inv}/print`, 'receipt-A5.pdf');
  check('S7.5-receipt', 'A5 receipt prints on one A5 page', r.pages === 1 && r.a5, `receipt-A5.pdf: ${r.pages} page, ${r.size} (A5 = 420×595 pt)`);
  const s = await pdfOf(`#/pets/${pet}/print`, 'pet-summary-A5.pdf');
  check('S4-summary', 'Pet summary prints / saves as PDF', s.pages >= 1 && s.a5, `pet-summary-A5.pdf: ${s.pages} page(s), ${s.size}`);
  // Phase 6: any past prescription can be found again and reprinted.
  const rxVisit = db.exec('SELECT visit_id FROM prescriptions LIMIT 1')[0]?.values[0][0];
  if (rxVisit) {
    const p = await pdfOf(`#/visits/${rxVisit}/prescription`, 'prescription-A5.pdf');
    const rxQr = await win.locator('.sheet .sheet-qr svg').count();
    check('rx-print', 'A past prescription reprints on one A5 page, with the clinic QR at the bottom left', p.pages === 1 && p.a5 && rxQr === 1, `prescription-A5.pdf: ${p.pages} page, ${p.size}; clinic QR: ${rxQr}`);
  }
  // 14 Nov 2026: lab report and X-ray request (A5, one page each), case report (A4).
  const labDay = db.exec(`SELECT taken_at FROM lab_results WHERE pet_id = '${pet}' ORDER BY taken_at DESC LIMIT 1`)[0]?.values[0][0];
  if (labDay) {
    const l = await pdfOf(`#/pets/${pet}/labs/${labDay}`, 'lab-report-A5.pdf');
    check('lab-print', 'A lab report prints on one A5 page with the customer ID', l.pages === 1 && l.a5 && (await win.locator('.lab-sheet').innerText()).includes('AC-'), `lab-report-A5.pdf: ${l.pages} page, ${l.size}`);
  }
  const x = await pdfOf(`#/pets/${pet}/xray-request`, 'xray-request-A5.pdf');
  check('xray-print', 'The X-ray request (every view in the menu) prints on one A5 page', x.pages === 1 && x.a5, `xray-request-A5.pdf: ${x.pages} page, ${x.size}`);
  // The health record booklet (14 Nov 2026): one A4 sheet, landscape, both sides, to fold in three.
  const hr = await pdfOf(`#/pets/${pet}/health-record`, 'health-record-A4.pdf', 'A4', '.hr-page');
  const stickers = await win.locator('.hr-sticker').count();
  check('health-record', 'The pet health record booklet prints on both sides of one A4 sheet (landscape) with a sticker box per vaccination',
    hr.pages === 2 && hr.a4land && stickers >= 6, `health-record-A4.pdf: ${hr.pages} pages, ${hr.size}; ${stickers} sticker boxes`);
  const lr = await pdfOf(`#/pets/${pet}/lab-request`, 'lab-request-A4.pdf', 'A4');
  check('lab-request-print', 'The lab request (the clinic\'s whole test list) prints on one A4 page', lr.pages === 1 && lr.a4, `lab-request-A4.pdf: ${lr.pages} page, ${lr.size}`);
  const c = await pdfOf(`#/pets/${pet}/report`, 'case-report-A4.pdf', 'A4');
  check('case-report', 'The case report prints on A4 with the owner, the history and the diagnoses', c.pages >= 1 && c.a4 && (await win.locator('.case-report').innerText()).includes('AC-'), `case-report-A4.pdf: ${c.pages} page(s), ${c.size}`);
  // Blank clinical report (5 Dec 2026): a paper form, two pages whether the paper is A5 or A4 (scaled up).
  const ba5 = await pdfOf(`#/pets/${pet}/blank-report`, 'blank-report-pet-A5.pdf', 'A5', '.sheet.blank');
  const filledName = (await win.locator('.sheet.blank.p1 table.pt').innerText()).includes('Luna');
  const ba4 = await pdfOf(`#/pets/${pet}/blank-report`, 'blank-report-pet-A4.pdf', 'A4', '.sheet.blank');
  const be5 = await pdfOf('#/reports/blank', 'blank-report-A5.pdf', 'A5', '.sheet.blank');
  const be4 = await pdfOf('#/reports/blank', 'blank-report-A4.pdf', 'A4', '.sheet.blank');
  check('blank-report', 'The blank clinical report prints on two pages, on A5 and on A4, with the pet\'s details or fully blank',
    filledName && [ba5, be5].every((r) => r.pages === 2 && r.a5) && [ba4, be4].every((r) => r.pages === 2 && r.a4),
    `with the pet (name on the form: ${filledName ? 'yes' : 'no'}): A5 ${ba5.pages} pages, A4 ${ba4.pages} pages; fully blank: A5 ${be5.pages} pages, A4 ${be4.pages} pages`);

  // "Save As PDF" on every printed document: the save dialog suggests "<client> - <pet> - <document>.pdf" and the saved
  // file has the document's page size (A5, A4, or the health record's A4 landscape).
  const pdfOut = path.join(out, 'save-as-pdf');
  fs.mkdirSync(pdfOut, { recursive: true });
  await app.evaluate(({ dialog }, dir) => {
    globalThis.__suggested = [];
    dialog.showSaveDialog = async (_w, opts) => {
      const name = String(opts.defaultPath).split(/[\\/]/).pop();
      globalThis.__suggested.push(name);
      return { canceled: false, filePath: `${dir}/${name}` };
    };
  }, pdfOut);
  const row = (sql) => db.exec(sql)[0].values[0];
  const [invOwner, invPet, invNo] = row(`SELECT o.full_name, p.name, i.number FROM invoices i JOIN owners o ON o.id = i.owner_id LEFT JOIN pets p ON p.id = i.pet_id WHERE i.id = '${inv}'`);
  const [petName, petOwner] = row(`SELECT p.name, o.full_name FROM pets p JOIN owners o ON o.id = p.owner_id WHERE p.id = '${pet}'`);
  const rxRow = db.exec("SELECT v.id, p.name, o.full_name FROM visits v JOIN pets p ON p.id = v.pet_id JOIN owners o ON o.id = p.owner_id WHERE EXISTS (SELECT 1 FROM prescriptions r WHERE r.visit_id = v.id) LIMIT 1")[0]?.values[0];
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const docs = [
    ['S7.5-save-pdf', 'receipt', `#/invoices/${inv}/print`, `${[invOwner, invPet, `Receipt ${invNo}`].filter(Boolean).join(' - ')}.pdf`, '.sheet.a5', 'a5'],
    ['S4-save-pdf', 'pet summary', `#/pets/${pet}/print`, `${petOwner} - ${petName} - Patient summary.pdf`, '.sheet.a5', 'a5'],
    ['case-report-save-pdf', 'case report', `#/pets/${pet}/report`, `${petOwner} - ${petName} - Medical case report.pdf`, '.sheet.a4', 'a4'],
    ['health-record-save-pdf', 'health record', `#/pets/${pet}/health-record`, `${petOwner} - ${petName} - Pet Health Record.pdf`, '.hr-page', 'a4land'],
  ];
  if (rxRow) docs.push(['rx-save-pdf', 'prescription', `#/visits/${rxRow[0]}/prescription`, new RegExp(`^${esc(`${rxRow[2]} - ${rxRow[1]} - Prescription `)}\\d{1,2} \\w{3} \\d{4}\\.pdf$`), '.rx-sheet', 'a5']);
  for (const [id, what, hash, expectName, sel, size] of docs) {
    await go(win, hash);
    await win.waitForSelector(sel);
    await sleep(300);
    await win.getByRole('button', { name: 'Save As PDF' }).click();
    await win.getByRole('button', { name: 'Show in folder' }).waitFor({ timeout: 15000 });
    const suggested = (await app.evaluate(() => globalThis.__suggested)).pop();
    const file = path.join(pdfOut, suggested);
    const text = fs.existsSync(file) ? fs.readFileSync(file).toString('latin1') : '';
    const box = text.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
    const [w, h] = box ? [Number(box[1]), Number(box[2])] : [0, 0];
    const near = (a, b) => Math.abs(a - b) < 3;
    const sized = { a5: near(w, 419.5) && near(h, 595.3), a4: near(w, 595.3) && near(h, 841.9), a4land: near(w, 841.9) && near(h, 595.3) }[size];
    const named = typeof expectName === 'string' ? suggested === expectName : expectName.test(suggested);
    check(id, `"Save As PDF" on the ${what} saves it named after the client, pet and document`, named && text.startsWith('%PDF') && sized,
      `suggested "${suggested}" (expected ${typeof expectName === 'string' ? `"${expectName}"` : expectName}), ${text.length} bytes, ${box ? `${Math.round(w)}×${Math.round(h)} pt` : 'no page'} (${size})`);
  }
}

// ------------------------------------------------------------------ 7. Arabic RTL pass
{
  await go(win, '#/');
  await win.locator('.account-btn').click();
  await win.getByRole('button', { name: 'العربية' }).click();
  const db = openDbFile();
  const one = (sql) => db.exec(sql)[0].values[0][0];
  const ownerId = one("SELECT id FROM owners WHERE full_name = 'Mona Hassan'");
  const petId = one("SELECT id FROM pets WHERE name = 'Luna'");
  const visitId = one(`SELECT id FROM visits WHERE pet_id = '${petId}' ORDER BY visited_at DESC LIMIT 1`);
  const invId = one("SELECT id FROM invoices WHERE number LIKE 'INV-2%' LIMIT 1");
  const routes = [
    ['dashboard', '#/'], ['owners', '#/owners'], ['owner-new', '#/owners/new'], ['owner-detail', `#/owners/${ownerId}`],
    ['pet-new', `#/owners/${ownerId}/pets/new`], ['pet-timeline', `#/pets/${petId}?tab=timeline`], ['pet-vaccinations', `#/pets/${petId}?tab=vaccinations`],
    ['pet-weight', `#/pets/${petId}?tab=weight`], ['pet-files', `#/pets/${petId}?tab=files`], ['pet-dental', `#/pets/${petId}?tab=dental`], ['pet-vision', `#/pets/${petId}?tab=vision`], ['pet-body', `#/pets/${petId}?tab=body`], ['pet-edit', `#/pets/${petId}/edit`],
    ['pet-prescriptions', `#/pets/${petId}?tab=prescriptions`], ['pet-labs', `#/pets/${petId}?tab=labs`],
    ['case-report', `#/pets/${petId}/report`], ['xray-request', `#/pets/${petId}/xray-request`],
    ['lab-request', `#/pets/${petId}/lab-request`], ['pet-requests', `#/pets/${petId}?tab=requests`],
    ['lost-found', '#/lost-found'], ['pet-exam', `#/pets/${petId}?tab=exam`], ['pet-tag', `#/pets/${petId}/tag`], ['health-record', `#/pets/${petId}/health-record`], ['prescription-print', `#/visits/${visitId}/prescription`], ['owner-card', `#/owners/${ownerId}/card`],
    ['pet-summary', `#/pets/${petId}/print`], ['pet-blank-report', `#/pets/${petId}/blank-report`], ['blank-report', '#/reports/blank'], ['visit-pick', '#/visits/new'], ['visit-new', `#/pets/${petId}/visits/new`], ['visit-edit', `#/visits/${visitId}/edit`],
    ['appointments-day', '#/appointments?view=day'], ['appointments-week', '#/appointments?view=week'], ['invoices', '#/invoices'], ['invoice-new', '#/invoices/new'],
    ['invoice-detail', `#/invoices/${invId}`], ['invoice-print', `#/invoices/${invId}/print`],
    ['settings-clinic', '#/settings?tab=clinic'], ['settings-prices', '#/prices'], ['settings-vaccines', '#/stock/vaccines'],
    ['settings-users', '#/settings?tab=users'], ['settings-lab', '#/settings?tab=lab'], ['settings-data', '#/settings?tab=data'], ['settings-server', '#/settings?tab=sync'],
    ['packages', '#/packages'], ['suppliers', '#/stock/suppliers'], ['reports-expenses', '#/reports?view=expenses'],
    ['settings-hours', '#/settings?tab=hours'], ['how-to', '#/how-to'],
  ];
  const problems = [];
  for (const [w, h, tag] of [[1366, 860, 'laptop'], [390, 844, 'phone']]) {
    await win.setViewportSize({ width: w, height: h });
    for (const [name, hash] of routes) {
      await go(win, hash);
      await sleep(150);
      const m = await win.evaluate(() => ({
        dir: document.documentElement.dir,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        latinOnly: !/[؀-ۿ]/.test(document.querySelector('.main')?.innerText ?? ''),
      }));
      if (m.dir !== 'rtl') problems.push(`${tag} ${name}: dir=${m.dir}`);
      if (m.overflow > 1) problems.push(`${tag} ${name}: scrolls sideways by ${m.overflow}px`);
      if (m.latinOnly) problems.push(`${tag} ${name}: no Arabic text on screen`);
      await win.screenshot({ path: path.join(out, 'rtl', `${tag}-${name}.png`) });
    }
    // drafts from opening visit forms are not real work; drop them
    await win.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('draft:')).forEach((k) => localStorage.removeItem(k)));
  }
  check('RTL', 'Arabic right-to-left on every screen, laptop and phone width', problems.length === 0, problems.length ? problems.join('; ') : `${routes.length} screens × 2 widths: dir=rtl, Arabic labels, no sideways scrolling (screenshots in rtl/)`);
  await win.setViewportSize({ width: 1366, height: 860 });
}

// ------------------------------------------------------------------ 8. relaunch: persistence + daily backup
await flushWait();
const beforeClose = counts(openDbFile());
await app.close();
// Make the file look like a database from version 0.1 (before clinic details existed): no logo/phone/address,
// old receipt footer, upgrade never run. Opening it must fill those in once.
// It is also turned back into schema 1 (role VET, no sync tables) to check the v2 upgrade: VET → ADMIN.
{
  const db = openDbFile();
  db.run("UPDATE clinic_settings SET logo_url = NULL, phone = '', whatsapp = '', address = '', receipt_footer = 'Thank you — شكراً لثقتكم' WHERE id = 1");
  db.run("DELETE FROM meta WHERE key = 'clinic_details_v1'");
  db.run('PRAGMA foreign_keys = OFF');
  for (const t of db.exec("SELECT name FROM sqlite_master WHERE type = 'trigger'")[0]?.values ?? []) db.run(`DROP TRIGGER ${t[0]}`);
  db.run(`CREATE TABLE users_v1 (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('VET','ASSISTANT')), locale TEXT NOT NULL DEFAULT 'ar', is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run("INSERT INTO users_v1 SELECT id, name, email, password_hash, CASE role WHEN 'ADMIN' THEN 'VET' ELSE 'ASSISTANT' END, locale, is_active, created_at, updated_at FROM users");
  db.run('DROP TABLE users');
  db.run('ALTER TABLE users_v1 RENAME TO users');
  // Version 0.1 visits had no pre-diagnosis columns (schema v4).
  db.run('DROP INDEX IF EXISTS visits_stage');
  for (const c of ['stage', 'urgency', 'history', 'heart_rate', 'resp_rate', 'intake_notes', 'intake_by', 'intake_at']) db.run(`ALTER TABLE visits DROP COLUMN ${c}`);
  // …nor patient alerts (schema v6).
  for (const c of ['alert_flags', 'alert_note']) db.run(`ALTER TABLE pets DROP COLUMN ${c}`);
  // …nor the drug list and treatment templates (schema v7).
  db.run('DROP TABLE drugs');
  db.run('DROP TABLE treatment_templates');
  // …nor stock (schema v8).
  db.run('DROP TABLE stock_moves');
  for (const c of ['track_stock', 'low_stock']) db.run(`ALTER TABLE price_items DROP COLUMN ${c}`);
  // …nor the check-up reminder stamp (schema v9).
  db.run('ALTER TABLE pets DROP COLUMN recall_sent_at');
  // …nor expenses (schema v10; stock batches went with stock_moves above).
  db.run('DROP TABLE expenses');
  // …nor lab results and consent forms (schema v11).
  db.run('DROP TABLE lab_results');
  db.run('DROP TABLE consents');
  // …nor the in-patient board (schema v12).
  db.run('DROP TABLE care_tasks');
  db.run('DROP TABLE admissions');
  // …nor the owner page link (schema v15), nor customer IDs (schema v16).
  db.run('ALTER TABLE owners DROP COLUMN portal_token');
  db.run('DROP INDEX IF EXISTS owners_code');
  db.run('ALTER TABLE owners DROP COLUMN code');
  // …nor saved X-ray / lab requests (schema v17), nor collar tags and lost & found (v18).
  db.run('DROP TABLE test_requests');
  db.run('DROP TABLE found_reports');
  db.run('ALTER TABLE pets DROP COLUMN tag_token');
  // …nor the physical examination on visits (v19).
  for (const c of ['bp_systolic', 'bp_diastolic', 'mucous_membrane', 'eyes', 'skin_coat', 'glands', 'glands_note', 'anal_glands', 'nails', 'fleas_ticks']) db.run(`ALTER TABLE visits DROP COLUMN ${c}`);
  // …nor the Dental / Vision charts (v21).
  db.run('DROP TABLE pet_chart_marks');
  db.run('ALTER TABLE pets DROP COLUMN eye_color');
  // …nor prepaid packages, suppliers and purchases, automatic WhatsApp (schema v22; stock_moves.purchase_id went with stock above).
  for (const t of ['package_uses', 'pet_packages', 'package_types', 'purchase_items', 'supplier_payments', 'purchases', 'suppliers', 'wa_messages']) db.run(`DROP TABLE ${t}`);
  db.run('ALTER TABLE owners DROP COLUMN wa_opt_out');
  for (const c of ['wa_auto', 'wa_auto_kinds', 'wa_auto_hour']) db.run(`ALTER TABLE clinic_settings DROP COLUMN ${c}`);
  // …nor guest appointments or the public booking page (schema v25): every appointment had a pet and an owner.
  db.run(`CREATE TABLE appointments_v1 (id TEXT PRIMARY KEY, pet_id TEXT NOT NULL REFERENCES pets(id), owner_id TEXT NOT NULL REFERENCES owners(id),
    scheduled_at TEXT NOT NULL, duration_min INTEGER NOT NULL DEFAULT 20, type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','DONE','NO_SHOW','CANCELLED')),
    notes TEXT, visit_id TEXT REFERENCES visits(id), reminder_sent_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`INSERT INTO appointments_v1 SELECT id, pet_id, owner_id, scheduled_at, duration_min, type, status, notes, visit_id, reminder_sent_at, created_at, updated_at
    FROM appointments WHERE pet_id IS NOT NULL AND status <> 'REQUESTED'`);
  db.run('DROP TABLE appointments');
  db.run('ALTER TABLE appointments_v1 RENAME TO appointments');
  db.run('CREATE INDEX appointments_scheduled ON appointments(scheduled_at)');
  db.run('ALTER TABLE clinic_settings DROP COLUMN online_booking');
  // …nor working hours or "How to use" videos (schema v29).
  db.run('DROP TABLE help_videos');
  db.run('ALTER TABLE clinic_settings DROP COLUMN working_hours');
  db.run('DROP TABLE sync_outbox');
  db.run('DROP TABLE sync_state');
  db.run("UPDATE meta SET value = '1' WHERE key = 'schema_version'");
  fs.writeFileSync(dbFile, Buffer.from(db.export()));
  db.close();
}
({ app, win } = await launch());
const loginLogo = await win.locator('.login .logo-plate img').first().isVisible();
await signIn(win);
const sideLogo = await win.locator('.side .logo-plate img').evaluate((img) => img.complete && img.naturalWidth > 0);
await flushWait();
const afterRelaunch = counts(openDbFile());
{
  const row = execOnce('SELECT logo_url, phone, address, receipt_footer FROM clinic_settings WHERE id = 1')[0].values[0];
  {
    const db2 = openDbFile();
    const ver = db2.exec("SELECT value FROM meta WHERE key = 'schema_version'")[0].values[0][0];
    const roles = db2.exec('SELECT role, COUNT(*) FROM users GROUP BY role')[0].values.map((r) => `${r[0]}×${r[1]}`).join(', ');
    const settingsLink = await win.locator('.nav a[href="#/settings"]').count();
    const noId = db2.exec("SELECT COUNT(*) FROM owners WHERE code IS NULL OR code NOT LIKE 'AC-%'")[0].values[0][0];
    const ids = db2.exec('SELECT COUNT(*), COUNT(DISTINCT code) FROM owners')[0].values[0];
    check('upgrade-codes', 'Updating gives every existing owner a customer ID, all different', noId === 0 && ids[0] === ids[1], `owners without an ID: ${noId}; ${ids[1]} different IDs for ${ids[0]} owners`);
    // Schema 29 (working hours, "How to use" videos) is there too.
    const v29 = db2.exec("SELECT COUNT(*) FROM pragma_table_info('clinic_settings') WHERE name = 'working_hours'")[0].values[0][0] === 1 &&
      db2.exec("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'help_videos'")[0].values[0][0] === 1;
    check('upgrade-roles', 'Updating from version 0.1 turns the Vet into an Admin and keeps every user', ver === CURRENT_SCHEMA && v29 && !roles.includes('VET') && roles.includes('ADMIN') && settingsLink === 1,
      `schema ${ver} (working hours and videos added: ${v29 ? 'yes' : 'NO'}); roles now ${roles}; the former Vet still has Settings: ${settingsLink ? 'yes' : 'no'}`);
  }
  check('upgrade', 'Updating an older install adds the clinic logo and details', loginLogo && sideLogo && String(row[0]).startsWith('data:image/png') && row[1] === '01227007428' && row[2] === '23 Montasser St, Al Huwaiteyah, Agouza, Giza Governorate 3753701' && row[3] === 'Where pets are people · شكراً لثقتكم',
    `0.1-style database (no logo, phone, address) reopened: logo on login ${loginLogo ? 'shown' : 'MISSING'}, in the sidebar ${sideLogo ? 'shown' : 'MISSING'}; stored logo ${String(row[0]).slice(0, 22)}…; phone ${row[1]}; address ${row[2]}; receipt footer "${row[3]}"`);
}
// Version 0.1.x stored the logo as a link into the install folder. Opening such a database must swap in the image.
await app.close();
{
  const db = openDbFile();
  db.run("UPDATE clinic_settings SET logo_url = 'file:///C:/Users/clinic/AppData/Local/Temp/2abc/resources/app.asar/dist/assets/clinic-logo-F2anZT9h.png?inline' WHERE id = 1");
  fs.writeFileSync(dbFile, Buffer.from(db.export()));
  db.close();
}
({ app, win } = await launch());
await signIn(win);
const linkFixedShown = await win.locator('.side .logo-plate img').evaluate((img) => img.complete && img.naturalWidth > 0);
await flushWait();
{
  const logo = String(execOnce('SELECT logo_url FROM clinic_settings WHERE id = 1')[0].values[0][0]);
  check('upgrade-link', 'A logo saved as a broken install-folder link is repaired', logo.startsWith('data:image/png') && linkFixedShown, `stored logo now ${logo.slice(0, 22)}…; image ${linkFixedShown ? 'drawn' : 'NOT drawn'} in the sidebar`);
}
// The upgrade runs once: a logo the vet removes afterwards must stay removed.
await app.close();
{
  const db = openDbFile();
  db.run('UPDATE clinic_settings SET logo_url = NULL WHERE id = 1');
  fs.writeFileSync(dbFile, Buffer.from(db.export()));
  db.close();
}
({ app, win } = await launch());
await signIn(win);
await flushWait();
{
  const logo = execOnce('SELECT logo_url FROM clinic_settings WHERE id = 1')[0].values[0][0];
  check('upgrade-once', 'The upgrade runs once and respects a removed logo', logo === null, `logo removed after the upgrade is still removed on the next start (logo_url = ${logo})`);
}
const backups = fs.readdirSync(path.join(dataDir, 'backups')).filter((f) => /^clinic-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f));
check('persist', 'Data survives closing and reopening the app', afterRelaunch.owners === beforeClose.owners && afterRelaunch.pets === beforeClose.pets && afterRelaunch.invoices === beforeClose.invoices, `${afterRelaunch.owners} owners / ${afterRelaunch.pets} pets / ${afterRelaunch.invoices} invoices before and after`);
check('S7.7-daily', 'Automatic daily backup copy exists', backups.length >= 1, `${backups.join(', ')} in data\\backups (taken when the app is first opened each day; last 14 kept)`);
await app.close();

// ------------------------------------------------------------------ report
const failed = results.filter((r) => !r.pass);
fs.writeFileSync(path.join(out, 'acceptance.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
const md = [
  '# Acceptance run',
  '',
  `Run ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`scripts/acceptance.mjs\` against the desktop build (Electron on Linux, same code as the Windows exe). ${results.length - failed.length}/${results.length} checks passed.`,
  '',
  '| Check | Scope reference | Result | Evidence |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.criterion} | ${r.id} | ${r.pass ? 'Pass' : '**Fail**'} | ${String(r.evidence).replace(/\|/g, '\\|')} |`),
  '',
].join('\n');
fs.writeFileSync(path.join(out, 'ACCEPTANCE.md'), md);
console.log(`\n${results.length - failed.length}/${results.length} passed → ${out}`);
process.exitCode = failed.length ? 1 : 0;
