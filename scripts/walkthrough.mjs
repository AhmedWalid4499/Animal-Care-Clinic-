// End-to-end walkthrough of the desktop app with demo data; saves a screenshot per screen.
// Usage: npm run build && xvfb-run -a node scripts/walkthrough.mjs [outDir]
// Exercises the acceptance checklist paths: login (both roles), owner → pet → visit, vaccination due on
// the dashboard, weight chart, invoice + partial payment + A5 receipt, settings, assistant lockout, working hours,
// and the How to use videos.
import { createRequire } from 'node:module';
const { _electron: electron } = createRequire(import.meta.url)('playwright'); // pre-installed or local devDependency
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const out = path.resolve(process.argv[2] || 'screenshots');
fs.mkdirSync(out, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-walk-'));
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: ['.', '--no-sandbox'],
  env: { ...process.env, SEED_DEMO: '1', CLINIC_DATA_DIR: dataDir },
});
const win = await app.firstWindow();
await win.setViewportSize({ width: 1366, height: 860 });
const errors = [];
win.on('pageerror', (e) => errors.push(String(e)));
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

let n = 0;
const shot = async (name) => {
  await win.waitForTimeout(350);
  const file = path.join(out, `${String(++n).padStart(2, '0')}-${name}.png`);
  await win.screenshot({ path: file });
  console.log('shot', file);
};
const go = async (hash) => {
  await win.evaluate((h) => (location.hash = h), hash);
  await win.waitForTimeout(300);
};
const step = async (label, fn) => {
  try {
    await fn();
  } catch (e) {
    errors.push(`${label}: ${e.message.split('\n')[0]}`);
    console.log('FAILED', label, e.message.split('\n')[0]);
  }
};

await win.waitForSelector('form');
await shot('login-ar');

// --- Vet, Arabic (default)
await win.getByRole('button', { name: 'مدير' }).click();
await win.locator('form button.primary').click();
await win.waitForSelector('.topbar');
await shot('dashboard-ar');

await step('quick search', async () => {
  await win.locator('.omni input').fill('Lun');
  await win.locator('.omni-results .hit').first().waitFor();
  await shot('dashboard-search-ar');
  await win.locator('.omni input').fill('');
});

// Switch to English for the rest of the vet walkthrough
await win.locator('.account-btn').click();
await win.locator('.account .language').click();
await shot('dashboard-en');

// The dashboard (redone 14 Nov 2026): greeting, search, four big buttons, one "Needs attention" list, then the day.
await step('dashboard: big buttons and what needs attention', async () => {
  await win.locator('.dash-hello h1', { hasText: 'Waleed' }).waitFor();
  const quick = (await win.locator('.quick .quick-btn').allInnerTexts()).map((s) => s.trim());
  for (const label of ['New visit', 'Pre-diagnosis', 'Book appointment', 'New owner']) {
    if (!quick.some((q) => q.startsWith(label))) throw new Error(`quick action missing: ${label} (${quick.join(' | ')})`);
  }
  const attn = win.locator('.section.attention');
  await attn.locator('.attn-ward', { hasText: 'overdue' }).waitFor(); // demo: Rocky's fluids
  await attn.locator('.attn-reminders', { hasText: 'vaccination' }).waitFor();
  await attn.locator('.attn-invoices', { hasText: 'unpaid' }).waitFor();
  await attn.locator('.low-stock', { hasText: 'Amoxicillin' }).waitFor(); // demo drug count 2 ≤ 3
  if (await win.locator('.glance-card').count()) throw new Error('the old counter cards are still on the dashboard');
  await win.locator('.section.schedule li').first().waitFor();
  await shot('dashboard-attention');
  // "Book appointment" opens a new booking straight away.
  await win.locator('.quick').getByRole('button', { name: 'Book appointment' }).click();
  await win.locator('.dialog input[type=datetime-local]').waitFor();
  await win.keyboard.press('Escape');
  await go('#/');
});

await step('owners', async () => {
  await go('#/owners');
  await shot('owners-en');
});

await step('owner detail', async () => {
  await win.getByText('Mona Hassan').first().click();
  await win.waitForSelector('text=Open invoices');
  await shot('owner-detail-en');
});

await step('duplicate phone warning', async () => {
  await go('#/owners/new');
  await win.getByLabel('Full name').fill('Test Duplicate');
  await win.getByLabel('Phone', { exact: true }).fill('010 1234 5678');
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Phone already used');
  await shot('owner-duplicate-warning');
  await win.keyboard.press('Escape');
});

await step('pet record', async () => {
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.pets li', { hasText: 'Luna' }).click();
  await win.waitForSelector('.tabs');
  await shot('pet-timeline');
  await win.getByRole('tab', { name: 'Vaccinations' }).click();
  await shot('pet-vaccinations');
  await win.getByRole('tab', { name: 'Weight chart' }).click();
  await win.waitForSelector('.recharts-line');
  await shot('pet-weight-chart');
});

await step('dental and vision tabs (change request 19 Nov)', async () => {
  await win.getByRole('tab', { name: 'Dental' }).click();
  await win.waitForSelector('svg.mouth');
  await shot('pet-dental');
  await win.locator('[aria-label*="(108)"]').first().click();
  await win.getByRole('button', { name: 'Tartar (calculus)' }).click();
  await win.getByRole('button', { name: 'Moderate' }).click();
  await win.getByRole('button', { name: 'Yellow' }).click();
  await win.locator('.inspector textarea').fill('Scale and polish');
  await win.locator('.inspector').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('.findings >> text=Scale and polish');
  await shot('pet-dental-finding');
  await win.getByRole('tab', { name: 'Vision' }).click();
  await win.waitForSelector('.eye-svg');
  await win.locator('.eye-parts').first().getByRole('button', { name: /Lens/ }).click();
  await win.getByRole('button', { name: 'Nuclear sclerosis' }).click();
  await win.locator('.inspector').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('.findings >> text=Nuclear sclerosis');
  await shot('pet-vision-finding');
  // Body tab (change request 20 Nov): record a wound on the cat's right front leg, then see the left side.
  await win.getByRole('tab', { name: 'Body' }).click();
  await win.waitForSelector('svg.body-svg');
  await win.locator('[aria-label="Right front leg"]').first().click();
  await win.getByRole('button', { name: 'Wound', exact: true }).click();
  await win.getByRole('button', { name: 'Red', exact: true }).click();
  await win.locator('.inspector textarea').fill('Small cut, cleaned');
  await win.locator('.inspector').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('.findings >> text=Small cut, cleaned');
  await shot('pet-body-finding');
  await win.getByRole('button', { name: 'Left side' }).click();
  await shot('pet-body-left');
  await win.getByRole('tab', { name: 'Timeline' }).click();
});

// Physical examination analytics (schema v19): the pet's vitals and findings in its Exam tab.
await step('exam analytics', async () => {
  const back = await win.evaluate(() => location.hash);
  await win.getByRole('tab', { name: 'Exam' }).click();
  await win.waitForSelector('.exam-table');
  await shot('pet-exam');
  await win.evaluate((h) => { location.hash = h; }, back);
  await win.waitForSelector('.tabs');
});

let invoiceHash = '';
await step('new visit with vaccination + prescription + follow-up', async () => {
  await win.locator('.pagehead').getByRole('button', { name: 'New visit' }).click();
  await win.waitForSelector('text=Visit type');
  await win.getByLabel('Complaint').fill('Rabies booster, mild itching');
  await win.getByLabel('Weight (kg)').fill('4.35');
  await win.getByLabel('Temperature (°C)').fill('38.6');
  await win.getByLabel('Heart rate (/min)').fill('180');
  await win.getByLabel('Diagnosis').fill('Healthy — mild flea dermatitis');
  await win.getByLabel('Systolic', { exact: true }).fill('135');
  await win.getByLabel('Diastolic', { exact: true }).fill('85');
  await win.locator('[data-exam=mucous_membrane]').getByRole('radio', { name: 'Pink (rose)' }).click();
  await win.getByLabel('Eyes').fill('Clear');
  await win.getByLabel('Hair and skin').fill('Flea dirt at the tail base');
  await win.locator('[data-exam=fleas_ticks]').getByRole('radio', { name: 'Yes' }).click();
  await win.locator('[data-exam=nails]').getByRole('radio', { name: 'Need trimming' }).click();
  await win.locator('.exam-editor').scrollIntoViewIfNeeded();
  await shot('visit-exam');
  await win.getByRole('button', { name: 'Add drug' }).click();
  await win.getByLabel('Drug').fill('Bravecto spot-on');
  await win.getByLabel('Dose').fill('1 pipette');
  await win.getByLabel('Frequency').fill('Once');
  await win.getByRole('button', { name: 'Add vaccination' }).click();
  await win.getByRole('button', { name: '+14 days' }).click();
  await shot('visit-form');
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Create an invoice?');
  await shot('visit-saved-invoice-prompt');
  await win.getByRole('button', { name: 'New invoice' }).click();
  await win.waitForSelector('text=Subtotal');
  await shot('invoice-form-from-visit');
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Record payment');
  invoiceHash = new URL(win.url()).hash; // the stock step voids this invoice at the end
  await win.getByRole('button', { name: 'Record payment' }).click();
  await win.getByLabel('Amount (EGP)').fill('300');
  await win.locator('.dialog').getByRole('button', { name: 'InstaPay' }).click();
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('.badge.warn');
  await shot('invoice-partial-payment');
  await win.getByRole('button', { name: 'Print A5 receipt' }).click();
  await win.waitForSelector('.sheet.a5');
  await shot('invoice-a5-receipt');
});

await step('appointments', async () => {
  await go('#/appointments?view=day');
  await shot('appointments-day');
  await go('#/appointments?view=week');
  await shot('appointments-week');
  await go('#/appointments?view=day');
  await win.locator('.slot.add').first().click();
  await win.locator('.dialog input[type=search]').fill('Rocky');
  await win.locator('.picker button').first().click();
  const now = new Date();
  const p = (x) => String(x).padStart(2, '0');
  await win.locator('.dialog input[type=datetime-local]').fill(`${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T10:10`);
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('text=Time already booked');
  await shot('appointment-overlap-warning');
  await win.keyboard.press('Escape');
});

await step('invoices list', async () => {
  await go('#/invoices');
  await shot('invoices');
});

await step('settings', async () => {
  await go('#/settings');
  await shot('settings-clinic');
  await go('#/prices');
  await shot('settings-prices');
  await go('#/stock/vaccines');
  await shot('settings-vaccines');
  await go('#/settings?tab=lab');
  await shot('settings-lab-extranet');
  await go('#/settings?tab=data');
  await shot('settings-data');
  // Updates have their own tab now (10 Nov 2026), not inside Data & backup.
  if (await win.locator('.tab-enter h2', { hasText: 'Updates' }).count()) throw new Error('Updates still under Data & backup');
  await go('#/settings?tab=updates');
  await win.locator('.section h2', { hasText: 'Updates' }).waitFor();
});

// The updater only runs in an installed app; push its "update downloaded" state from the main process to
// check the banner (everyone) and the Settings → Updates section render it.
await step('update ready banner', async () => {
  const ready = { current: '0.1.0', auto: true, supported: true, reason: null, status: 'ready', version: '0.1.7', progress: 100, error: null, releasesUrl: '' };
  await app.evaluate(({ BrowserWindow }, st) => BrowserWindow.getAllWindows()[0].webContents.send('update:state', st), ready);
  await win.locator('.update-banner.ready').waitFor();
  await win.getByRole('checkbox', { name: 'Update automatically' }).waitFor();
  // The sidebar says so too, with a restart button, and Settings gets a dot.
  await win.locator('.side-update.ready', { hasText: 'restart now' }).waitFor();
  await win.locator('.side .nav a .dot-badge').waitFor();
  await shot('update-ready');
  await win.locator('.update-banner .btn.ghost').click(); // Later
  if (await win.locator('.update-banner').count()) throw new Error('Later did not hide the banner');
});

// macOS opened from the dmg / a translocated copy: Settings explains, shows where it runs from, offers the move.
await step('mac not in Applications', async () => {
  const misplaced = { current: '0.1.0', auto: true, supported: false, reason: 'mac-move', status: 'idle', version: null, progress: 0, error: null, releasesUrl: 'https://example.invalid', appPath: '/Volumes/Animal Care Clinic 0.1.1-universal/Animal Care Clinic.app' };
  await app.evaluate(({ BrowserWindow }, st) => BrowserWindow.getAllWindows()[0].webContents.send('update:state', st), misplaced);
  await win.getByRole('button', { name: 'Move to Applications' }).waitFor();
  await win.getByText('/Volumes/Animal Care Clinic 0.1.1-universal/').waitFor();
  await win.locator('.section:has(h2:text("Updates"))').scrollIntoViewIfNeeded();
  await shot('update-mac-move');
});

// Patient alerts, the vaccination certificate and the reminders screen (6 Nov 2026 change requests).
await step('patient alerts, certificate, reminders', async () => {
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.waitForSelector('.tabs');
  const petHash = await win.evaluate(() => location.hash);
  await win.locator('.pagehead').getByRole('button', { name: 'Edit' }).click();
  await win.getByLabel('Aggressive / bites').check();
  await win.getByLabel('Allergy', { exact: true }).check();
  await win.getByLabel('Alert details').fill('Penicillin – muzzle before handling');
  await win.locator('.actionbar .btn.primary').click();
  await win.locator('.pet-alerts.big .alert-chip.danger', { hasText: 'Aggressive' }).waitFor();
  await win.locator('.pet-alerts.big .alert-chip', { hasText: 'Penicillin' }).waitFor();
  await shot('pet-alerts');
  // The alert follows the pet into the pre-diagnosis.
  await go(`${petHash.split('?')[0]}/intake`);
  await win.locator('.page .pet-alerts .alert-chip', { hasText: 'Allergy' }).waitFor();
  // Bilingual certificate.
  await go(`${petHash.split('?')[0]}/certificate`);
  await win.locator('.cert-title', { hasText: 'Vaccination Certificate' }).waitFor();
  await win.locator('.cert-title', { hasText: 'شهادة تطعيم' }).waitFor();
  if ((await win.locator('.certificate tbody tr').count()) < 3) throw new Error('certificate is missing rows');
  await shot('vaccination-certificate');
  // Health record booklet (14 Nov 2026): A4 landscape, both sides, a sticker box per vaccination.
  await go(`${petHash.split('?')[0]}/health-record`);
  await win.locator('.hr-page.hr-inside .hr-sticker').first().waitFor();
  await shot('health-record');
  await win.locator('.seg button', { hasText: 'Blank' }).click();
  await shot('health-record-blank');
  // Reminders: tomorrow's appointments + this week's vaccinations, each with WhatsApp.
  await go('#/');
  await win.locator('.attn-reminders').getByRole('button', { name: 'Send reminders' }).click();
  await win.locator('.reminders h2', { hasText: 'Vaccinations due this week' }).waitFor();
  if ((await win.locator('.reminders .btn.wa').count()) < 1) throw new Error('no WhatsApp buttons on the reminders list');
  await shot('reminders');
});

// Reports for the Admin: today's cash (the partial payment taken above) and the monthly report.
await step('reports: end-of-day cash and monthly', async () => {
  // Pricing in the sidebar holds Invoices, Reports and the Price list.
  const navText = await win.locator('.side .nav').innerText();
  if (!navText.includes('Invoices & prices') || navText.includes('Reports')) throw new Error(`sidebar: ${navText.replace(/\n/g, ' | ')}`);
  await win.locator('.side .nav a', { hasText: 'Invoices & prices' }).click();
  await win.locator('.section-tabs a', { hasText: 'Reports' }).click();
  await win.locator('.side .nav a.active', { hasText: 'Invoices & prices' }).waitFor();
  if ((await win.locator('.section-tabs a').allInnerTexts()).join('|') !== 'Invoices|Reports|Price list|Packages') throw new Error('pricing tabs');
  await win.locator('.tile.main', { hasText: 'Collected' }).waitFor();
  const rows = await win.locator('.reports table.t').nth(1).locator('tbody tr.link').count();
  if (rows < 1) throw new Error('no payments in today\'s cash report');
  await win.locator('.reports table.t', { hasText: 'Dr. Waleed El-Bourgy' }).first().waitFor();
  await shot('report-day');
  await win.locator('.reports .report-kind button', { hasText: 'Monthly' }).click();
  await win.locator('.recharts-bar-rectangle >> visible=true').first().waitFor();
  await win.locator('.reports h2', { hasText: 'Who owes money' }).waitFor();
  await shot('report-month');
});

// Dose calculator + treatment templates (demo drugs/template from SEED_DEMO).
await step('dose calculator and treatment templates', async () => {
  await go('#/stock/drugs');
  if ((await win.locator('.section-tabs a').allInnerTexts()).join('|') !== 'Stock|Vaccine catalogue|Drugs|Suppliers') throw new Error('stock tabs');
  await win.locator('.side .nav a.active', { hasText: 'Stock' }).waitFor();
  await win.locator('table.t tr', { hasText: 'Meloxicam 1.5 mg/ml (demo)' }).waitFor();
  await shot('settings-drugs');
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.waitForSelector('.tabs');
  await win.locator('.pagehead').getByRole('button', { name: 'New visit' }).click();
  await win.getByRole('button', { name: 'Use template' }).click();
  await win.locator('.tpl-list li', { hasText: 'Gastroenteritis, standard (demo)' }).click();
  const diag = await win.getByLabel('Diagnosis').inputValue();
  if (diag !== 'Acute gastroenteritis') throw new Error(`template diagnosis not filled: "${diag}"`);
  const firstDose = await win.locator('.repeat.rx').first().getByLabel('Dose').inputValue();
  if (firstDose !== '0.4 mg (0.27 ml)') throw new Error(`meloxicam dose for 4.35 kg: "${firstDose}"`);
  await win.locator('.dose-hint', { hasText: '4.35 kg × 0.1 mg/kg = 0.4 mg' }).waitFor();
  // Add amoxicillin by hand and take the calculated dose.
  await win.getByRole('button', { name: 'Add drug' }).click();
  await win.locator('.repeat.rx').nth(1).getByLabel('Drug').fill('Amoxicillin 250 mg tablet (demo)');
  await win.getByRole('button', { name: 'Use this dose' }).click();
  const amox = await win.locator('.repeat.rx').nth(1).getByLabel('Dose').inputValue();
  if (amox !== '87 mg (0.25 tablets)') throw new Error(`amoxicillin dose for 4.35 kg: "${amox}"`);
  await shot('visit-dose-calculator');
  // Save the visit's treatment as a new template.
  await win.getByRole('button', { name: 'Save as template' }).click();
  await win.locator('.dialog input[type=text]').fill('Gastro + antibiotic');
  await win.locator('.dialog .btn.primary').click();
  await win.getByRole('button', { name: 'Cancel' }).last().click();
  await win.locator('.side .nav a', { hasText: 'Treatment templates' }).click();
  await win.locator('table.t tr', { hasText: 'Gastro + antibiotic' }).waitFor();
});

// Stock (demo: vaccines tracked with 24 delivered, deworming tracked with 3 = running low).
await step('stock: running low, restock, invoice takes out, void gives back', async () => {
  const onHand = async (name) => Number(await win.locator('.stock table.t tbody tr', { hasText: name }).locator('td').nth(1).innerText());
  await go('#/');
  await win.locator('.low-stock', { hasText: 'Deworming' }).waitFor();
  await win.locator('.low-stock', { hasText: 'VX-2609' }).waitFor(); // demo vaccine batch expiring in 20 days
  await shot('dashboard-low-stock');
  await win.locator('.side .nav a', { hasText: 'Stock' }).click();
  await win.locator('.stock table.t tr', { hasText: 'Deworming' }).locator('.badge.warn').waitFor();
  // The visit's invoice above billed one vaccine administration: 24 − 1.
  if ((await onHand('Vaccine administration')) !== 23) throw new Error(`vaccines on hand after the invoice: ${await onHand('Vaccine administration')}`);
  await win.locator('.stock table.t tr', { hasText: 'Deworming' }).getByRole('button', { name: 'Restock' }).click();
  await win.getByLabel('How many arrived').fill('10');
  await win.locator('.dialog').getByLabel('Batch').fill('DW-77');
  await win.locator('.dialog').getByLabel('Expires').fill('2027-03-01');
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  // Expiring soon: the older vaccine batch, of which 7 are probably left (23 on hand − 16 from the newer batch).
  const exp = win.locator('.expiring tr', { hasText: 'VX-2609' });
  await exp.waitFor();
  if (!(await exp.innerText()).includes('7')) throw new Error(`expiring row: ${await exp.innerText()}`);
  await win.locator('.stock table.t tr', { hasText: 'Deworming' }).locator('.badge.ok').waitFor();
  if ((await onHand('Deworming')) !== 13) throw new Error(`deworming after restock: ${await onHand('Deworming')}`);
  await shot('stock');
  await win.locator('.stock table.t tr', { hasText: 'Vaccine administration' }).locator('td').first().click();
  await win.locator('.dialog tr', { hasText: 'Invoice' }).locator('td.neg').waitFor();
  await shot('stock-history');
  await win.keyboard.press('Escape');
  // Voiding the invoice puts the vaccine back.
  await go(invoiceHash);
  await win.locator('.pagehead').getByRole('button', { name: 'More' }).click();
  await win.getByRole('menuitem', { name: 'Void invoice' }).click();
  await win.locator('.dialog .btn.danger').click();
  await go('#/stock');
  if ((await onHand('Vaccine administration')) !== 24) throw new Error(`vaccines after voiding: ${await onHand('Vaccine administration')}`);
  if (await win.locator('.side .nav a', { hasText: 'Stock' }).count() !== 1) throw new Error('no Stock in the sidebar');
  await go('#/');
  // The note stays for the expiring vaccine batch, but nothing is running low any more.
  if (await win.locator('.low-stock', { hasText: 'Deworming' }).count()) throw new Error('running low still shown after restocking');
  await win.locator('.low-stock', { hasText: 'Expiring soon' }).waitFor();
});

// Expenses and profit (Admin).
await step('expenses and profit', async () => {
  await go('#/reports?view=expenses');
  await win.locator('table.expenses tr', { hasText: 'Landlord (demo)' }).waitFor();
  await win.getByRole('button', { name: 'Add expense' }).click();
  await win.getByLabel('Amount (EGP)').fill('1500');
  await win.locator('.dialog').getByLabel('Category').selectOption('UTILITIES');
  await win.locator('.dialog').getByLabel('Paid to').fill('Electricity company');
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.locator('table.expenses tr', { hasText: 'Electricity company' }).waitFor();
  const total = await win.locator('.tile.main b').innerText();
  // Demo: rent 8,000 + supplies 1,250 + 1,500 now.
  if (!total.replace(/[^\d]/g, '').startsWith('10750')) throw new Error(`month total: ${total}`);
  await shot('reports-expenses');
  await win.locator('.reports .report-kind button', { hasText: 'Monthly' }).click();
  await win.locator('.tile', { hasText: 'Profit' }).waitFor();
  await shot('report-month-profit');
});

// Prepaid packages (schema v22, 16 Nov 2026): the Admin's list, sold to a pet with its invoice, sessions used from the
// pet's record and on the visit form.
await step('prepaid packages', async () => {
  await go('#/packages');
  await win.getByRole('button', { name: 'Add package' }).click();
  const d = win.locator('.dialog');
  await d.getByLabel('Package name').fill('Kitten package (test)');
  await d.getByLabel('Price (EGP)').fill('1200');
  await d.getByLabel('Item').first().fill('Rabies vaccine (test)');
  await d.getByLabel('How many').first().fill('2');
  await d.getByRole('button', { name: 'Add item' }).click();
  await d.getByLabel('Item').nth(1).fill('Deworming (test)');
  await shot('package-edit');
  await d.getByRole('button', { name: 'Save' }).click();
  await win.locator('table.packages tr', { hasText: 'Kitten package (test)' }).waitFor();
  await shot('packages');
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.pets li', { hasText: 'Luna' }).click();
  await win.locator('.pet-packages').getByRole('button', { name: 'Sell a package' }).click();
  const pkgOpt = await win.locator('.dialog select option', { hasText: 'Kitten package (test)' }).getAttribute('value');
  await win.locator('.dialog select').first().selectOption(pkgOpt);
  await shot('package-sell');
  await win.locator('.dialog').getByRole('button', { name: 'Sell a package' }).click();
  await win.waitForSelector('text=Record payment');
  await win.locator('text=Kitten package (test)').first().waitFor();
  await shot('package-invoice');
  await win.goBack();
  await win.locator('.pet-packages', { hasText: 'Kitten package (test)' }).waitFor();
  const rabies = win.locator('.pet-packages .pkg-line-chip', { hasText: 'Rabies vaccine (test)' });
  if (!(await rabies.innerText()).includes('2 of 2 left')) throw new Error(`sold package: ${await rabies.innerText()}`);
  await rabies.getByRole('button', { name: 'Use 1' }).click();
  await win.locator('.pet-packages .pkg-line-chip', { hasText: '1 of 2 left' }).waitFor();
  await shot('pet-packages');
  // On the visit form: tick the last rabies dose.
  await win.locator('.pagehead').getByRole('button', { name: 'New visit' }).click();
  await win.locator('.visit-packages').waitFor();
  await win.locator('.visit-packages').getByLabel(/Rabies vaccine \(test\)/).check();
  await win.locator('.visit-packages').scrollIntoViewIfNeeded();
  await shot('visit-packages');
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Create an invoice?');
  await win.locator('.dialog footer').getByRole('button', { name: 'Close', exact: true }).click();
  await win.locator('.pet-packages .pkg-line-chip', { hasText: 'Rabies vaccine (test)' }).waitFor();
  const after = await win.locator('.pet-packages .pkg-line-chip', { hasText: 'Rabies vaccine (test)' }).innerText();
  if (!after.includes('0 of 2 left')) throw new Error(`after the visit: ${after}`);
  // The package's history: undo the session used from the record.
  await win.locator('.pet-packages').getByRole('button', { name: 'Kitten package (test)' }).click();
  await win.locator('.dialog tr', { hasText: 'Rabies vaccine (test)' }).first().waitFor();
  await shot('package-history');
  await win.locator('.dialog').getByRole('button', { name: 'Undo' }).first().click();
  await win.locator('.dialog').last().getByRole('button', { name: 'Confirm' }).click();
  await win.keyboard.press('Escape');
  await win.locator('.pet-packages .pkg-line-chip', { hasText: '1 of 2 left' }).waitFor();
});

// Suppliers and purchases (schema v22): a delivery restocks tracked items, what is owed, voiding takes the stock back.
await step('suppliers and purchases', async () => {
  const onHand = async (name) => Number(await win.locator('.stock table.t tbody tr', { hasText: name }).locator('td').nth(1).innerText());
  await go('#/stock');
  const before = await onHand('Deworming');
  await go('#/stock/suppliers');
  await win.getByRole('button', { name: 'Add supplier' }).click();
  await win.locator('.dialog').getByLabel('Supplier name').fill('Pharma Co (test)');
  await win.locator('.dialog').getByLabel('Phone').fill('01001234567');
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.locator('.pagehead', { hasText: 'Pharma Co (test)' }).waitFor();
  await win.getByRole('button', { name: 'New purchase' }).click();
  const d = win.locator('.dialog');
  await d.getByLabel('Their invoice no.').fill('PH-1001');
  const item = d.locator('.buy-line').first();
  const opt = await item.locator('select option', { hasText: 'Deworming' }).first().getAttribute('value');
  await item.locator('select').selectOption(opt);
  await item.getByLabel('Qty').fill('5');
  await item.getByLabel('Unit cost (EGP)').fill('40');
  await d.getByRole('button', { name: 'Add line' }).click();
  const other = d.locator('.buy-line').nth(1);
  await other.getByLabel('Description').fill('Exam gloves (box)');
  await other.getByLabel('Qty').fill('2');
  await other.getByLabel('Unit cost (EGP)').fill('75');
  await d.getByLabel('Paid now (EGP)').fill('100');
  await shot('purchase-new');
  await d.getByRole('button', { name: 'Save' }).click();
  await win.locator('.supplier .tile.main', { hasText: '250' }).waitFor();
  await shot('supplier-detail');
  await go('#/stock');
  if ((await onHand('Deworming')) !== before + 5) throw new Error(`deworming after the delivery: ${await onHand('Deworming')} (was ${before})`);
  await go('#/stock/suppliers');
  await win.locator('table.t tr', { hasText: 'Pharma Co (test)' }).waitFor();
  await shot('suppliers');
  await win.locator('table.t tr', { hasText: 'Pharma Co (test)' }).click();
  await win.locator('.supplier table.t tr', { hasText: 'PH-1001' }).first().click(); // the purchase (its payment row names it too)
  await win.locator('.dialog').getByRole('button', { name: 'Void purchase' }).click();
  await win.getByRole('button', { name: 'Confirm', exact: true }).click();
  await win.locator('.supplier .tile.main', { hasText: 'In credit' }).waitFor();
  await go('#/stock');
  if ((await onHand('Deworming')) !== before) throw new Error(`deworming after voiding: ${await onHand('Deworming')} (was ${before})`);
  await go('#/reports?view=expenses');
  await win.locator('.tile', { hasText: 'Paid to suppliers' }).waitFor();
});

// Automatic WhatsApp (schema v22): an owner can be left out of automatic reminders.
await step('owner: no automatic WhatsApp', async () => {
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.pagehead').getByRole('button', { name: 'Edit' }).click();
  await win.getByLabel('No automatic WhatsApp reminders').check();
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Open invoices');
  await win.locator('.pagehead').getByRole('button', { name: 'Edit' }).click();
  if (!(await win.getByLabel('No automatic WhatsApp reminders').isChecked())) throw new Error('opt-out not saved');
  await win.getByLabel('No automatic WhatsApp reminders').uncheck();
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForSelector('text=Open invoices');
});

// Drug counts and a treatment template printed for the owner (7 Nov 2026).
await step('drug counts', async () => {
  await go('#/stock/drugs');
  const amox = win.locator('table.t tr', { hasText: 'Amoxicillin' });
  await amox.locator('.badge.warn').waitFor();
  const melox = win.locator('table.t tr', { hasText: 'Meloxicam' });
  await melox.getByRole('button', { name: 'Count' }).click();
  await win.locator('.dialog input[type=number]').fill('5');
  await win.locator('.dialog .btn.primary').click();
  await melox.locator('b.num', { hasText: '5' }).waitFor();
  await shot('drugs-counts');
});

await step('treatment template printed for the owner', async () => {
  await go('#/templates');
  await win.locator('table.t tr', { hasText: 'Gastroenteritis, standard (demo)' }).getByRole('button', { name: 'Print' }).click();
  // No separate "How to use" box any more (10 Nov 2026); a drug's own instructions stay under its name, headed Rx.
  await win.locator('.rx-sheet th', { hasText: 'Rx' }).waitFor();
  await win.locator('.rx-sheet td', { hasText: 'With food' }).waitFor();
  if (await win.locator('.rx-sheet', { hasText: 'How to use' }).count()) throw new Error('"How to use" still printed');
  // Without a patient the dose is a blank to write on; with Luna it is worked out from her weight.
  if (!(await win.locator('.rx-sheet tbody .blank').count())) throw new Error('no blank dose line');
  await win.locator('.tpl-patient .searchbox input').fill('Luna');
  await win.locator('.tpl-patient .picker button', { hasText: 'Luna' }).first().click();
  await win.locator('.rx-sheet', { hasText: '0.27 ml' }).waitFor();
  await win.locator('.rx-sheet', { hasText: 'Mona Hassan' }).waitFor();
  await shot('template-prescription');
});

// In-patient board (7 Nov 2026). Demo: Rocky in cage A1 with an overdue fluids change.
await step('in-patient board', async () => {
  await go('#/');
  await win.locator('.attn-ward', { hasText: '1 in-patient treatment(s) overdue' }).waitFor();
  await win.locator('.attn-ward').getByRole('button', { name: 'Open in-patients' }).click(); // the row opens the board
  const rocky = win.locator('.ward-card', { hasText: 'Rocky' });
  await rocky.locator('li.overdue', { hasText: 'IV fluids bag change' }).waitFor();
  await shot('ward');
  await rocky.locator('li.overdue').getByRole('button', { name: 'Given' }).click();
  await rocky.locator('li.overdue').waitFor({ state: 'detached' });
  // Admit Max for the night with a treatment every 12 hours, three times.
  await win.getByRole('button', { name: 'Admit a patient' }).click();
  await win.locator('.dialog .searchbox input').fill('Max');
  await win.locator('.dialog .picker button', { hasText: 'Max' }).first().click();
  await win.locator('.dialog').getByLabel('Cage').fill('B2');
  await win.locator('.dialog .btn.primary').click();
  const max = win.locator('.ward-card', { hasText: 'Max' });
  await max.getByRole('button', { name: 'Add treatment' }).click();
  await win.locator('.dialog').getByLabel('Treatment').fill('Meloxicam 0.6 ml by mouth');
  await win.locator('.dialog').getByLabel('Repeat').selectOption('12');
  await win.locator('.dialog .btn.primary').click();
  if ((await max.locator('.tasks li', { hasText: 'Meloxicam' }).count()) !== 3) throw new Error('three treatment times expected');
  await shot('ward-two-patients');
  await max.getByRole('button', { name: 'Discharge' }).click();
  await win.locator('.dialog .btn.primary').click();
  await max.waitFor({ state: 'detached' });
});

// Lab results and the consent form (7 Nov 2026).
await step('lab results with trend', async () => {
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.locator('.tabs button', { hasText: 'Lab results' }).click();
  // Demo: creatinine 2.6 at the emergency (above 2.4) is flagged.
  await win.locator('table.labs tr.flag', { hasText: 'Creatinine' }).first().waitFor();
  await win.getByRole('button', { name: 'Add results' }).click();
  const row = win.locator('.dialog .lab-row').first();
  await row.getByLabel('Test').fill('Creatinine'); // known: fills unit and range
  if ((await row.getByLabel('Unit').inputValue()) !== 'mg/dL') throw new Error('unit not remembered');
  await row.getByLabel('Result').fill('3.1');
  await win.locator('.dialog').getByLabel('Panel').fill('Kidney panel (demo)');
  await win.locator('.dialog .btn.primary').click();
  await win.locator('table.labs tr.flag', { hasText: '3.1' }).waitFor();
  await win.locator('table.labs').first().getByRole('button', { name: 'Creatinine' }).click();
  await win.locator('.lab-trend .recharts-line-dot').nth(2).waitFor(); // three creatinine results
  await shot('pet-lab-results');
});

await step('consent form signed on screen', async () => {
  await win.locator('.pagehead').getByRole('button', { name: 'Print & forms' }).click();
  await win.getByRole('menuitem', { name: 'Consent form' }).click();
  await win.getByLabel('Procedure').fill('Spay (ovariohysterectomy)');
  await win.getByLabel('Estimated cost (EGP)').fill('2500');
  // Sending it to sign at home is the default (27 Nov 2026); the owner is here, so they sign on screen.
  await win.getByRole('radio', { name: 'The owner is here: sign on screen' }).click();
  const sign = win.getByRole('button', { name: 'Sign and save' });
  if (!(await sign.isDisabled())) throw new Error('saving allowed without a signature');
  await win.getByLabel('I have read this form and agree').check();
  // Centred, clear of the sticky action bar at the bottom.
  await win.locator('.sigpad canvas').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const pad = await win.locator('.sigpad canvas').boundingBox();
  await win.mouse.move(pad.x + 30, pad.y + 100);
  await win.mouse.down();
  for (const [dx, dy] of [[60, -50], [110, 20], [170, -40], [240, 10]]) await win.mouse.move(pad.x + 30 + dx, pad.y + 100 + dy, { steps: 6 });
  await win.mouse.up();
  await shot('consent-form');
  await sign.click();
  await win.locator('.consent-sheet', { hasText: 'Spay (ovariohysterectomy)' }).waitFor();
  await win.locator('.consent-sign img[src^="data:image/png"]').waitFor();
  await shot('consent-signed');
  await win.getByRole('button', { name: 'Back' }).click();
  await win.locator('.consents li', { hasText: 'Spay (ovariohysterectomy)' }).waitFor();
});

await step('consent form sent to sign at home', async () => {
  // 27 Nov 2026 change request: the owner doesn't have to be at the clinic. The form is made, sent (PDF, WhatsApp, the
  // owner's page) and the signed copy that comes back is uploaded.
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.locator('.pagehead').getByRole('button', { name: 'Print & forms' }).click();
  await win.getByRole('menuitem', { name: 'Consent form' }).click();
  await win.getByLabel('Procedure').fill('Dental cleaning under anaesthesia');
  const make = win.getByRole('button', { name: 'Make the form to send' });
  if ((await win.getByRole('radio', { name: 'Send it to sign at home' }).getAttribute('aria-checked')) !== 'true') throw new Error('sending is not the default');
  await shot('consent-send-form');
  await make.click();
  await win.locator('.consent-panel .badge', { hasText: "Waiting for the owner's signature" }).waitFor();
  await win.locator('.consent-sheet .consent-paper').waitFor(); // blank lines to sign by hand
  if (await win.locator('.consent-sheet .consent-sign img').count()) throw new Error('a sent form shows a signature');
  await shot('consent-sent');
  // The signed copy came back on WhatsApp: staff upload it.
  const signed = path.join(out, 'signed-consent.png');
  await win.locator('.consent-sheet').screenshot({ path: signed });
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, signed);
  await win.locator('.upload-signed').click();
  await win.locator('.consent-panel .badge', { hasText: 'Signed' }).waitFor();
  await win.locator('.consent-copy img').waitFor();
  await shot('consent-signed-copy');
  await win.getByRole('button', { name: 'Back' }).click();
  await win.locator('.consents li', { hasText: 'Dental cleaning under anaesthesia' }).filter({ hasText: 'Signed' }).waitFor();
});

// Prescription sheet for the owner, "not seen in a while", activity log (7 Nov 2026).
await step('prescription sheet for the owner', async () => {
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.waitForSelector('.tabs');
  // The timeline's gastritis visit has two prescriptions.
  await win.locator('.tl > li', { hasText: 'Gastritis' }).getByRole('button', { name: 'Prescription' }).click();
  await win.locator('.rx-sheet', { hasText: 'Metoclopramide' }).waitFor();
  await win.locator('.rx-sheet', { hasText: 'For how long' }).waitFor({ timeout: 1000 }).catch(() => {}); // app is in English → English sheet
  await win.locator('.seg button', { hasText: 'العربية' }).click();
  await win.locator('.rx-sheet[dir=rtl]', { hasText: 'روشتة علاج' }).waitFor();
  if (!(await win.locator('.rx-sheet', { hasText: '5 يوم' }).count())) throw new Error('Arabic sheet: duration missing');
  await shot('prescription-sheet-ar');
  await win.locator('.seg button', { hasText: 'English' }).click();
  await win.locator('.rx-sheet[dir=ltr]', { hasText: 'Twice daily' }).waitFor();
  await shot('prescription-sheet-en');
});

await step('not seen in a while', async () => {
  await go('#/reminders?tab=recall');
  const zeus = win.locator('.recall .list li', { hasText: 'Zeus' });
  await zeus.waitFor();
  if (!(await zeus.innerText()).includes('14 mo ago')) throw new Error(`Zeus row: ${await zeus.innerText()}`);
  // Mishmish (seen 12 months ago) has an appointment today: not on the list.
  if (await win.locator('.recall .list li', { hasText: 'مشمش' }).count()) throw new Error('a pet with an appointment is on the list');
  await shot('recall');
  await win.locator('.seg button', { hasText: '18 months' }).click();
  await win.locator('.recall .list li', { hasText: 'Zeus' }).waitFor({ state: 'detached' });
  await win.locator('.seg button', { hasText: '12 months' }).click();
  await zeus.waitFor();
});

await step('activity log', async () => {
  await go('#/settings?tab=activity');
  // The template saved earlier in this walkthrough, by the Admin.
  await win.locator('table.activity tr', { hasText: 'Added treatment template' }).first().waitFor();
  await win.locator('table.activity tr', { hasText: 'Signed in' }).first().waitFor();
  await shot('settings-activity');
  await win.getByLabel('What').selectOption('stock');
  await win.locator('table.activity tr', { hasText: 'Added stock movement' }).first().waitFor();
  if (await win.locator('table.activity tr', { hasText: 'Signed in' }).count()) throw new Error('filter by kind still shows sign-ins');
  await win.locator('table.activity tbody tr').first().click();
  await win.locator('.dialog', { hasText: 'qty' }).waitFor();
  await win.keyboard.press('Escape');
});

// Working hours (change request, 15 Dec 2026): the Admin closes Fridays and shortens Saturdays; Appointments follow.
const nextDay = (weekday) => {
  const d = new Date();
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
await step('working hours', async () => {
  await go('#/settings?tab=hours');
  const friday = win.locator('.hours-row', { hasText: 'Friday' });
  await friday.getByRole('checkbox').uncheck();
  const saturday = win.locator('.hours-row', { hasText: 'Saturday' });
  await saturday.locator('input[type=time]').first().fill('10:00');
  await saturday.locator('input[type=time]').last().fill('18:30');
  await shot('settings-working-hours');
  await win.getByRole('button', { name: 'Save', exact: true }).click();
  await win.waitForTimeout(300);
  const stored = await win.evaluate(() => document.body.innerText.includes('Closed'));
  if (!stored) throw new Error('Friday not shown as closed');

  await go(`#/appointments?view=day&date=${nextDay(5)}`);
  await win.waitForSelector('text=The clinic is closed on Friday');
  await shot('appointments-closed-day');
  await go(`#/appointments?view=day&date=${nextDay(6)}`);
  // .off rows only make room for a booking outside the hours (the demo request for tomorrow at 19:20, on a Friday).
  const firstHour = await win.locator('.slot:not(.off) .h').first().innerText();
  const lastHour = await win.locator('.slot:not(.off) .h').last().innerText();
  if (firstHour !== '10:00' || lastHour !== '18:00') throw new Error(`Saturday rows ${firstHour}–${lastHour}, expected 10:00–18:00`);
  await go(`#/appointments?view=week&date=${nextDay(5)}`);
  await win.locator('.week .day.closed').first().waitFor();
  await shot('appointments-week-closed');

  // Booking on a Friday warns, and Save anyway still books it.
  await go(`#/appointments?view=day&date=${nextDay(5)}`);
  await win.locator('.pagehead').getByRole('button', { name: 'New appointment' }).click();
  await win.locator('.dialog input[type=search]').fill('Rocky');
  await win.locator('.picker button').first().click();
  await win.locator('.dialog .warn-text', { hasText: 'closed on Friday' }).waitFor();
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.waitForSelector('text=Outside working hours');
  await shot('appointment-outside-hours');
  await win.locator('.dialog').getByRole('button', { name: 'Save anyway' }).click();
  await win.locator('.dialog').waitFor({ state: 'detached' });
  await win.waitForSelector('.slots .appt');
});

// "How to use" (change request, 15 Dec 2026): the Admin adds a video; it plays inside the app, and seeking works.
const sampleVideo = path.resolve('scripts/fixtures/sample-video.mp4');
await step('how to use: add and play a video', async () => {
  await go('#/how-to');
  await win.waitForSelector('text=No videos here yet. Add the first one.');
  await shot('how-to-empty');
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, sampleVideo);
  await win.locator('.section', { hasText: 'The lab' }).getByRole('button', { name: 'Add video' }).click();
  await win.getByRole('button', { name: 'Choose video…' }).click();
  await win.waitForSelector('text=sample-video.mp4');
  await win.getByLabel('Title').fill('Running a blood test');
  await win.getByLabel('What it shows').fill('Sample, centrifuge, analyser, printing the result.');
  await win.locator('.dialog').getByRole('button', { name: 'Save' }).click();
  await win.locator('.dialog').waitFor({ state: 'detached' });
  const video = win.locator('.section', { hasText: 'The lab' }).locator('.video-card:not(.builtin) video');
  await video.waitFor();
  const ok = await seekTo(video, 3);
  if (!(ok.duration > 3.5 && Math.abs(ok.at - 3) < 0.5)) throw new Error(`video did not load/seek: ${JSON.stringify(ok)}`);
  if (!fs.readdirSync(path.join(dataDir, 'videos')).some((f) => f.endsWith('.mp4'))) throw new Error('video file not kept in data/videos');
  await shot('how-to-video');
});

// The lab module guides come with the app (docs/how-to/, clinic-video://builtin/): they play and seek, in either language.
await step('how to use: built-in lab guide', async () => {
  const card = win.locator('.video-card.builtin');
  await card.locator('video').waitFor();
  const en = await seekTo(card.locator('video'), 120);
  if (!(en.duration > 200 && Math.abs(en.at - 120) < 1)) throw new Error(`built-in English guide did not load/seek: ${JSON.stringify(en)}`);
  if (!(await card.locator('video').getAttribute('src')).endsWith('lab-module-guide-en.mp4')) throw new Error('English app did not pick the English guide');
  await card.getByRole('button', { name: 'العربية' }).click();
  await win.waitForFunction(() => document.querySelector('.video-card.builtin video')?.getAttribute('src')?.endsWith('lab-module-guide-ar.mp4'));
  const ar = await seekTo(card.locator('video'), 60);
  if (!(ar.duration > 200 && Math.abs(ar.at - 60) < 1)) throw new Error(`built-in Arabic guide did not load/seek: ${JSON.stringify(ar)}`);
  if (await card.getByRole('button', { name: /^Edit/ }).count()) throw new Error('a built-in video can be edited');
  await shot('how-to-builtin');
});

/** Load a <video>, seek to `at` seconds; resolves with what happened. */
function seekTo(video, at) {
  return video.evaluate((v, at) => new Promise((resolve) => {
    const done = (r) => resolve(r);
    const seek = () => {
      v.addEventListener('seeked', () => done({ duration: v.duration, at: v.currentTime }), { once: true });
      v.currentTime = at;
    };
    if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
    v.addEventListener('error', () => done({ error: v.error && v.error.code }), { once: true });
    setTimeout(() => done({ timeout: true, readyState: v.readyState }), 8000);
  }), at);
}

await step('dark mode', async () => {
  await go('#/');
  await win.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await shot('dashboard-dark');
  await win.evaluate(() => document.documentElement.removeAttribute('data-theme'));
});

await step('assistant cannot reach settings', async () => {
  await win.locator('.account-btn').click();
  await win.locator('.account .logout').click();
  await win.getByLabel('Email', { exact: true }).fill('assistant@clinic.local');
  await win.getByLabel('Password', { exact: true }).fill('assist123');
  await win.locator('form button.primary').click();
  await win.waitForSelector('.topbar');
  await go('#/settings');
  await win.waitForSelector('text=Settings are for admins only');
  await shot('assistant-blocked-settings');
  // Dental / Vision are read-only for the assistant
  await go('#/owners');
  await win.getByText('Mona Hassan').first().click();
  await win.locator('.list li', { hasText: 'Luna' }).first().click();
  await win.getByRole('tab', { name: 'Dental' }).click();
  await win.locator('[aria-label*="(307)"]').first().click();
  await win.waitForSelector('text=Only doctors and admins can change the chart.');
  if (await win.locator('.inspector textarea').count()) throw new Error('assistant can edit the dental chart');
  await shot('assistant-dental-readonly');
});

// The front desk records the pre-diagnosis for a patient who is not in the system yet, and sends them to the vet.
await step('assistant pre-diagnosis for a new patient', async () => {
  await go('#/');
  await win.getByRole('button', { name: 'Pre-diagnosis' }).click();
  await win.getByRole('button', { name: 'New patient' }).click();
  await win.getByLabel('Phone', { exact: true }).fill('01055501234');
  await win.getByLabel("Owner's name").fill('Hoda Sami');
  await win.getByLabel("Pet's name").fill('Simba');
  await win.getByRole('radio', { name: 'Cat' }).check();
  await shot('assistant-new-patient');
  await win.getByRole('button', { name: 'Add patient and continue' }).click();
  await win.waitForSelector('.seg.urgency');
  await win.locator('.seg.urgency button').nth(1).click(); // soon
  await win.locator('form input[type=text]').first().fill('Not eating for two days');
  await shot('assistant-pre-diagnosis');
  await win.getByRole('button', { name: 'Send to the vet' }).click();
  await win.locator('.section.queue li', { hasText: 'Simba' }).waitFor();
  await shot('assistant-queue');
  // Same phone again: the owner is recognised and their pet offered, so no duplicate owner is created.
  await win.getByRole('button', { name: 'Pre-diagnosis' }).click();
  await win.getByRole('button', { name: 'New patient' }).click();
  await win.getByLabel('Phone', { exact: true }).fill('01055501234');
  await win.locator('.owner-found', { hasText: 'Hoda Sami' }).waitFor();
  await win.locator('.owner-found button', { hasText: 'Simba' }).waitFor();
  await shot('assistant-owner-found');
  // The assistant can still correct the pre-diagnosis while the patient waits, but cannot start a full visit.
  await go('#/');
  await win.locator('.section.queue li', { hasText: 'Simba' }).click();
  await win.waitForSelector('.seg.urgency');
  await go('#/visits/new');
  await win.waitForSelector('text=Only doctors and admins');
});

// Assistants (and Doctors) have their own Settings: check for updates, restart to update, their account.
await step('assistant settings: updates and account', async () => {
  await go('#/');
  await win.locator('.side .nav a', { hasText: 'Settings' }).click();
  await win.waitForSelector('text=Your account');
  const ready = { current: '0.1.12', auto: true, supported: true, reason: null, status: 'ready', version: '0.1.13', progress: 100, error: null, releasesUrl: '' };
  await app.evaluate(({ BrowserWindow }, st) => BrowserWindow.getAllWindows()[0].webContents.send('update:state', st), ready);
  await win.getByRole('button', { name: 'Check for updates now' }).waitFor();
  await win.locator('.section').getByRole('button', { name: 'Restart and update' }).waitFor();
  await win.locator('.auto-state', { hasText: 'Automatic updates: On' }).waitFor();
  if (await win.getByRole('checkbox', { name: 'Update automatically' }).count()) throw new Error('an assistant can switch automatic updates');
  await win.locator('.my-account').getByRole('button', { name: 'Change my password' }).waitFor();
  await shot('assistant-settings');
});

await step('assistant watches How to use', async () => {
  await go('#/how-to');
  await win.locator('video').first().waitFor();
  if (await win.getByRole('button', { name: 'Add video' }).count()) throw new Error('assistant can add videos');
  if (await win.locator('.video-card button[aria-label^="Edit"]').count()) throw new Error('assistant can edit videos');
  await shot('assistant-how-to');
});

await step('phone layout', async () => {
  await win.setViewportSize({ width: 390, height: 844 });
  await go('#/');
  await shot('phone-dashboard');
  await go('#/how-to');
  await win.locator('video').first().waitFor();
  await shot('phone-how-to');
  // Every main screen fits a phone without sideways scrolling.
  for (const h of ['#/', '#/owners', '#/owners/new', '#/appointments?view=day', '#/appointments?view=week', '#/invoices', '#/invoices/new', '#/stock', '#/ward']) {
    await go(h);
    const over = await win.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 0) throw new Error(`${h} scrolls sideways by ${over}px`);
  }
});

// Persistence: the database file must exist on disk.
const dbFile = path.join(dataDir, 'clinic.sqlite');
await win.waitForTimeout(800);
console.log('db file', dbFile, fs.existsSync(dbFile) ? `${fs.statSync(dbFile).size} bytes` : 'MISSING');
await app.close();
if (errors.length) {
  console.log('ERRORS:\n' + errors.join('\n'));
  process.exitCode = 1;
} else console.log('walkthrough OK');
