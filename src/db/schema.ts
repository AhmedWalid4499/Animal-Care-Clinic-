import type { Database } from 'sql.js';
// SQLite translation of DATABASE.md (schema v1).
// Conventions kept from the Postgres design: UUID text keys, created_at/updated_at on every table,
// enums as CHECKed text, soft delete via status. Differences forced by SQLite:
//  * money is INTEGER piastres (1 EGP = 100) instead of Decimal(10,2) — no float rounding;
//  * timestamps are ISO-8601 text; dates-only (date_of_birth) are 'YYYY-MM-DD';
//  * vaccine_types.species is a comma-separated list ('DOG,CAT') instead of a Postgres array;
//  * attachments keep the file bytes in attachment_blobs so one .sqlite file is the whole backup.
export const SCHEMA_VERSION = 29;

// HAMSTER, TURTLE: added 20 Nov 2026 with the Body tab (change request, Ahmed), schema v23.
const species = `'DOG','CAT','BIRD','RABBIT','REPTILE','HAMSTER','TURTLE','OTHER'`;
const visitType = `'CHECKUP','VACCINATION','SURGERY','EMERGENCY','FOLLOW_UP','OTHER'`;
// Pre-diagnosis (Phase 5): a Doctor records the intake, the patient waits for the vet (stage WAITING), the vet
// takes the patient (WITH_VET) and completes the same visit (DONE). Complaint, weight and temperature are the
// visit's own columns; these are the rest of the intake.
const visitIntake = `stage TEXT NOT NULL DEFAULT 'DONE' CHECK (stage IN ('WAITING','WITH_VET','DONE')),
  urgency TEXT CHECK (urgency IN ('ROUTINE','SOON','EMERGENCY')),
  history TEXT,
  heart_rate INTEGER,
  resp_rate INTEGER,
  intake_notes TEXT,
  intake_by TEXT REFERENCES users(id),
  intake_at TEXT`;
// Physical examination (schema v19, 14 Nov 2026, change request): recorded with the weight and temperature, at the
// pre-diagnosis or by the vet. Choices are plain text checked by the app (MUCOUS_MEMBRANES… in types.ts), not by
// CHECK, so a choice added later does not mean rebuilding the visits table. NULL = not examined.
const visitExam = `bp_systolic INTEGER,
  bp_diastolic INTEGER,
  mucous_membrane TEXT,
  eyes TEXT,
  skin_coat TEXT,
  glands TEXT,
  glands_note TEXT,
  anal_glands TEXT,
  nails TEXT,
  fleas_ticks TEXT`;
// Dental & Vision charts (change request, 19 Nov 2026): one row per (pet, chart, part) holding the vet's current finding.
// The id is '<pet_id>:<chart>:<part>', so two devices marking the same tooth offline merge into one row on sync.
// part = Triadan number for teeth ('104', '508'), 'PALATE' / 'GUM_UPPER' / 'GUM_LOWER' / 'TONGUE' / 'MOUTH',
// or '<OD|OS>.<EYELIDS|THIRD_EYELID|CONJUNCTIVA|CORNEA|IRIS|PUPIL|LENS|GLOBE>' / 'EYES'. Never deleted: reset = conditions NULL.
const chartMarks = `CREATE TABLE IF NOT EXISTS pet_chart_marks (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  chart TEXT NOT NULL CHECK (chart IN ('DENTAL','VISION','BODY')),
  part TEXT NOT NULL,
  conditions TEXT,
  severity INTEGER CHECK (severity IN (1,2,3)),
  shade TEXT,
  notes TEXT,
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS pet_chart_marks_part ON pet_chart_marks(pet_id, chart, part);`;
// Profile card (chat change request, 28 Nov 2026, Teams style): what the others see on your card and next to your name in the chat.
// availability: NULL = automatic (Available / Away / Offline from the app), or a status the person chose.
const userCard = `job_title TEXT,
  phone TEXT,
  photo_url TEXT,
  availability TEXT CHECK (availability IN ('BUSY','DND','BRB','AWAY','SURGERY')),
  status_note TEXT`;
const ts = `created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

// Dose calculator and treatment templates (schema v7, 6 Nov 2026). drugs: the clinic's own list, entered by the Admin;
// the app only does the arithmetic (dose_mg_kg × weight, ÷ concentration per ml/tablet, capped at max_mg).
// treatment_templates.prescriptions is JSON: [{ drug, drug_id?, dose, frequency, duration_days, instructions }].
// Stock (schema v8, 6 Nov 2026): price items can be tracked; stock_moves is an append-only log (restock +, invoice −,
// count correction ±) and the quantity on hand is its sum, so moves made on different devices simply add up.
const stockTable = `CREATE TABLE IF NOT EXISTS stock_moves (
  id TEXT PRIMARY KEY,
  price_item_id TEXT NOT NULL REFERENCES price_items(id),
  qty REAL NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('RESTOCK','INVOICE','ADJUST')),
  invoice_id TEXT REFERENCES invoices(id),
  note TEXT,
  user_id TEXT REFERENCES users(id),
  at TEXT NOT NULL,
  ${ts}
);
CREATE INDEX IF NOT EXISTS stock_moves_item ON stock_moves(price_item_id);
CREATE INDEX IF NOT EXISTS stock_moves_invoice ON stock_moves(invoice_id);`;
// Schema v10 (7 Nov 2026): a restock can say which batch arrived and when it expires (Stock → expiring soon), and the
// clinic's own expenses (Admin) so the monthly report shows profit. Expenses are voided, never deleted.
const stockBatchCols = `ALTER TABLE stock_moves ADD COLUMN batch_no TEXT;
ALTER TABLE stock_moves ADD COLUMN expires_at TEXT;`;
export const EXPENSE_CATEGORIES_SQL = "'RENT','SALARIES','SUPPLIES','UTILITIES','EQUIPMENT','MAINTENANCE','MARKETING','OTHER'";
const expensesTable = `CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  spent_at TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (${EXPENSE_CATEGORIES_SQL})),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'CASH' CHECK (method IN ('CASH','INSTAPAY','CARD','OTHER')),
  payee TEXT,
  note TEXT,
  user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  ${ts}
);
CREATE INDEX IF NOT EXISTS expenses_date ON expenses(spent_at);`;
// Schema v11 (7 Nov 2026): lab results (one row per value, with the reference range used, so trends can be charted) and
// signed consent forms (append-only: a signed form is never changed; the signature is a PNG data URL).
const labResultsTable = `CREATE TABLE IF NOT EXISTS lab_results (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  taken_at TEXT NOT NULL,
  panel TEXT,
  analyte TEXT NOT NULL,
  value REAL,
  value_text TEXT,
  unit TEXT,
  ref_low REAL,
  ref_high REAL,
  note TEXT,
  user_id TEXT REFERENCES users(id),
  attachment_id TEXT,
  request_id TEXT,
  ${ts}
);
CREATE INDEX IF NOT EXISTS lab_results_pet ON lab_results(pet_id, taken_at);`;
// The consents table as v11 made it (signed on screen only). Schema v26 rebuilds it as consentsTable().
const clinicalDocs = `${labResultsTable}
CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  procedure TEXT NOT NULL,
  anaesthesia INTEGER NOT NULL DEFAULT 1,
  estimate INTEGER,
  notes TEXT,
  signer_name TEXT NOT NULL,
  signature TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  ${ts}
);
CREATE INDEX IF NOT EXISTS consents_pet ON consents(pet_id);`;
// Schema v26 (27 Nov 2026, change request): a consent form can be sent to the owner to sign at home. Until it comes back
// it has no signature, so signer_name / signature / signed_at may be empty. status: AWAITING (sent, waiting for the
// owner) → RECEIVED (the owner uploaded a signed copy on their page; staff check it) → SIGNED; or CANCELLED. method:
// SCREEN (signed on screen), UPLOAD (staff uploaded the signed copy), OWNER_PAGE (the owner uploaded it). on_page = shown
// on the owner's page. pdf_id = the blank form as a PDF (made by the desktop app), signed_file_id = the signed copy;
// both are attachments of the pet. reviewed_by = who uploaded or accepted the signed copy. SIGNED / CANCELLED never change.
const consentsTable = (name: string) => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  procedure TEXT NOT NULL,
  anaesthesia INTEGER NOT NULL DEFAULT 1,
  estimate INTEGER,
  notes TEXT,
  signer_name TEXT,
  signature TEXT,
  signed_at TEXT,
  user_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'SIGNED' CHECK (status IN ('AWAITING','RECEIVED','SIGNED','CANCELLED')),
  method TEXT,
  sent_at TEXT,
  on_page INTEGER NOT NULL DEFAULT 0,
  pdf_id TEXT,
  signed_file_id TEXT,
  reviewed_by TEXT,
  ${ts}
);`;
// Schema v12 (7 Nov 2026): the in-patient board. An admission is a pet staying in the clinic; its care tasks are
// timed treatments (a repeating one is stored as one row per time) that anyone ticks off; the vet admits and discharges.
// Schema v17 (14 Nov 2026): X-ray and lab requests the vet gives the owner, kept in the pet's history. items = the
// ticked keys, comma-separated (X-ray: XRAY_MENU in src/screens/Documents.tsx; lab: src/lib/lab-tests.json). Never
// deleted: CANCELLED instead. Admin + Doctor write them (server/rules.mjs); the owner page shows them.
const requestTables = `CREATE TABLE IF NOT EXISTS test_requests (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  kind TEXT NOT NULL CHECK (kind IN ('XRAY','LAB')),
  items TEXT,
  other TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','DONE','CANCELLED')),
  requested_by TEXT REFERENCES users(id),
  requested_at TEXT NOT NULL,
  ${ts}
);
CREATE INDEX IF NOT EXISTS test_requests_pet ON test_requests(pet_id, requested_at);`;
// Schema v20 (14 Nov 2026): a saved request's PDF (attachments.id) and what it was made from. Added after the table (not
// in it), so an install older than v17 creates test_requests at v17 and gains these at v20 like everyone else.
const requestPdfCols = `ALTER TABLE test_requests ADD COLUMN pdf_id TEXT;
ALTER TABLE test_requests ADD COLUMN pdf_key TEXT;`;
// Schema v18 (14 Nov 2026): lost & found. Someone scans a pet's collar tag (pets.tag_token) and presses Alert: the
// clinic server writes a report (with the finder's location if they allowed it); devices only mark it handled.
const foundTables = `CREATE TABLE IF NOT EXISTS found_reports (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  owner_id TEXT REFERENCES owners(id),
  reported_at TEXT NOT NULL,
  lat REAL,
  lng REAL,
  accuracy_m REAL,
  finder_name TEXT,
  finder_phone TEXT,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','HANDLED')),
  handled_by TEXT REFERENCES users(id),
  handled_at TEXT,
  ${ts}
);
CREATE INDEX IF NOT EXISTS found_reports_status ON found_reports(status, reported_at);`;
// Schema v22 (16 Nov 2026, change requests): prepaid packages, supplier purchases, automatic WhatsApp reminders.
// Packages: the Admin's catalogue (package_types, items = JSON [{ key, label, qty, vaccine_type_id? }]); selling one to a
// pet copies its name, items and price into pet_packages (so a later catalogue change doesn't alter what was sold) and
// makes an invoice for the price. Each session used is a package_uses row (append-only; VOID to undo), so uses recorded
// on two devices simply add up; left = qty − active uses.
const packageTables = `CREATE TABLE IF NOT EXISTS package_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  species TEXT,
  price INTEGER NOT NULL DEFAULT 0,
  valid_days INTEGER,
  items TEXT NOT NULL,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  ${ts}
);
CREATE TABLE IF NOT EXISTS pet_packages (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  owner_id TEXT NOT NULL REFERENCES owners(id),
  package_type_id TEXT REFERENCES package_types(id),
  name TEXT NOT NULL,
  items TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  expires_at TEXT,
  invoice_id TEXT REFERENCES invoices(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CANCELLED')),
  sold_by TEXT REFERENCES users(id),
  notes TEXT,
  ${ts}
);
CREATE INDEX IF NOT EXISTS pet_packages_pet ON pet_packages(pet_id, status);
CREATE TABLE IF NOT EXISTS package_uses (
  id TEXT PRIMARY KEY,
  pet_package_id TEXT NOT NULL REFERENCES pet_packages(id),
  item_key TEXT NOT NULL,
  visit_id TEXT REFERENCES visits(id),
  used_at TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  ${ts}
);
CREATE INDEX IF NOT EXISTS package_uses_package ON package_uses(pet_package_id);`;
// Suppliers (Admin): a purchase is one delivery with its lines; a line for a tracked price item restocks it (its RESTOCK
// stock move carries purchase_id and is reconciled from the lines on every save and void, like invoices do). What the
// clinic owes a supplier = active purchases − active payments. Supplier payments count as money spent in the monthly
// report. Purchases and payments are voided, never deleted; purchase_items are replaced when their purchase is edited.
const supplierTables = `CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  ${ts}
);
CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchased_at TEXT NOT NULL,
  reference TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  user_id TEXT REFERENCES users(id),
  ${ts}
);
CREATE INDEX IF NOT EXISTS purchases_supplier ON purchases(supplier_id, purchased_at);
CREATE TABLE IF NOT EXISTS purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  price_item_id TEXT REFERENCES price_items(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  batch_no TEXT,
  expires_at TEXT,
  ${ts}
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  purchase_id TEXT REFERENCES purchases(id),
  paid_at TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'CASH' CHECK (method IN ('CASH','INSTAPAY','CARD','OTHER')),
  reference TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  user_id TEXT REFERENCES users(id),
  ${ts}
);
CREATE INDEX IF NOT EXISTS supplier_payments_supplier ON supplier_payments(supplier_id, paid_at);`;
// Automatic WhatsApp (WhatsApp Business Cloud API, sent by the clinic server, never by a device): the Admin's switch
// and choices on clinic_settings, an owner can be left out (owners.wa_opt_out), and every message the server sent or
// failed to send is a wa_messages row (written only by the server, read-only on devices).
const waTables = `CREATE TABLE IF NOT EXISTS wa_messages (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_id TEXT REFERENCES owners(id),
  pet_id TEXT REFERENCES pets(id),
  ref_id TEXT,
  phone TEXT,
  template TEXT,
  status TEXT NOT NULL,
  error TEXT,
  wa_id TEXT,
  sent_at TEXT NOT NULL,
  ${ts}
);
CREATE INDEX IF NOT EXISTS wa_messages_sent ON wa_messages(sent_at);`;
const v22Cols = `ALTER TABLE stock_moves ADD COLUMN purchase_id TEXT;
ALTER TABLE owners ADD COLUMN wa_opt_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clinic_settings ADD COLUMN wa_auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clinic_settings ADD COLUMN wa_auto_kinds TEXT;
ALTER TABLE clinic_settings ADD COLUMN wa_auto_hour INTEGER;`;
const wardTables = `CREATE TABLE IF NOT EXISTS admissions (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  admitted_at TEXT NOT NULL,
  reason TEXT,
  cage TEXT,
  vet_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'IN' CHECK (status IN ('IN','OUT')),
  discharged_at TEXT,
  discharge_note TEXT,
  user_id TEXT REFERENCES users(id),
  ${ts}
);
CREATE INDEX IF NOT EXISTS admissions_status ON admissions(status);
CREATE TABLE IF NOT EXISTS care_tasks (
  id TEXT PRIMARY KEY,
  admission_id TEXT NOT NULL REFERENCES admissions(id),
  task TEXT NOT NULL,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DUE' CHECK (status IN ('DUE','DONE','SKIPPED')),
  done_at TEXT,
  done_by TEXT REFERENCES users(id),
  note TEXT,
  ${ts}
);
CREATE INDEX IF NOT EXISTS care_tasks_admission ON care_tasks(admission_id, due_at);`;
// Schema v13 (7 Nov 2026, at Ahmed's request): how many of each drug the clinic has (a plain count the Admin keeps,
// with a "running low" level), and a short "how to use" note on treatment templates, printed for the owner.
const v13Cols = `ALTER TABLE drugs ADD COLUMN stock_qty REAL;
ALTER TABLE drugs ADD COLUMN stock_unit TEXT;
ALTER TABLE drugs ADD COLUMN low_stock REAL;
ALTER TABLE treatment_templates ADD COLUMN owner_note TEXT;`;
// Schema v14 (10 Nov 2026, customer request): a person can hold several roles (e.g. Admin and Doctor). users.roles is
// the comma-separated list; users.role stays the highest of them (Admin > Doctor > Assistant) and is what decides
// permissions here and on the server, so older apps and the server rules keep working unchanged.
const v14Cols = `ALTER TABLE users ADD COLUMN roles TEXT;`;
const calcTables = `CREATE TABLE IF NOT EXISTS drugs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dose_mg_kg REAL NOT NULL,
  concentration REAL,
  unit TEXT NOT NULL DEFAULT 'ml' CHECK (unit IN ('ml','tablet','capsule','mg')),
  max_mg REAL,
  frequency TEXT,
  duration_days INTEGER,
  species TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  ${ts}
);
CREATE TABLE IF NOT EXISTS treatment_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  diagnosis TEXT,
  treatment_notes TEXT,
  prescriptions TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  ${ts}
);`;

// Guest appointments (schema v25, change request 25 Nov 2026): a booking for someone with no owner/pet record yet
// (booked by phone at the desk, or from the public booking page /book). pet_id/owner_id stay empty and the guest_*
// columns hold what we know; when the guest arrives the front desk registers them and pet_id/owner_id are filled in.
// A guest appointment may be hard-deleted (no-show, declined request). REQUESTED = sent from the public booking page,
// waiting for staff to accept (→ SCHEDULED) or decline (→ deleted).
const appointmentsTable = (name: string) => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  pet_id TEXT REFERENCES pets(id),
  owner_id TEXT REFERENCES owners(id),
  scheduled_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 20,
  type TEXT NOT NULL CHECK (type IN (${visitType})),
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('REQUESTED','SCHEDULED','DONE','NO_SHOW','CANCELLED')),
  notes TEXT,
  visit_id TEXT REFERENCES visits(id),
  reminder_sent_at TEXT,
  guest_name TEXT,
  guest_phone TEXT,
  guest_pet_name TEXT,
  guest_species TEXT,
  source TEXT NOT NULL DEFAULT 'CLINIC' CHECK (source IN ('CLINIC','ONLINE')),
  ${ts}
);`;

// Working hours (v29, 15 Dec 2026, change request): JSON array of 7 entries, index = day of the week (0 = Sunday), each
// {"open":"17:00","close":"22:00"} or null when the clinic is closed that day. NULL = the clinic's published hours
// (src/lib/clinic-info.json → hours). The Admin edits them in Settings → Working hours; Appointments, online booking
// and the clinic page follow them (src/lib/hours.ts, server/booking.mjs).
// "How to use" videos (v29): the rows sync like any table; the video files never enter this database (sql.js keeps
// the whole file in memory): the desktop app keeps them in data/videos/, the clinic server on its volume.
const helpVideos = `CREATE TABLE IF NOT EXISTS help_videos (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('APP','LAB')),
  title TEXT NOT NULL,
  description TEXT,
  file_name TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  uploaded_by TEXT REFERENCES users(id),
  ${ts}
);`;

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','DOCTOR','ASSISTANT','LAB')),
  locale TEXT NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en')),
  is_active INTEGER NOT NULL DEFAULT 1,
  notify_off TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  lab_name TEXT,
  ${userCard},
  answers_calls INTEGER NOT NULL DEFAULT 0,
  ${ts}
);

CREATE TABLE owners (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  whatsapp TEXT,
  email TEXT,
  address TEXT,
  national_id TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  portal_token TEXT,
  code TEXT,
  ${ts}
);
CREATE INDEX owners_full_name ON owners(full_name);
CREATE INDEX owners_phone ON owners(phone);

CREATE TABLE pets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  name TEXT NOT NULL,
  species TEXT NOT NULL CHECK (species IN (${species})),
  breed TEXT,
  sex TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (sex IN ('MALE','FEMALE','UNKNOWN')),
  is_neutered INTEGER NOT NULL DEFAULT 0,
  date_of_birth TEXT,
  dob_is_estimate INTEGER NOT NULL DEFAULT 0,
  color TEXT,
  microchip_no TEXT UNIQUE,
  photo_url TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DECEASED','TRANSFERRED')),
  deceased_at TEXT,
  notes TEXT,
  alert_flags TEXT,
  alert_note TEXT,
  recall_sent_at TEXT,
  tag_token TEXT,
  eye_color TEXT,
  ${ts}
);
CREATE INDEX pets_owner ON pets(owner_id);
CREATE INDEX pets_name ON pets(name);

CREATE TABLE price_items (
  id TEXT PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('CONSULTATION','VACCINE','SURGERY','MEDICATION','BOARDING','GROOMING','OTHER')),
  unit_price INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  track_stock INTEGER NOT NULL DEFAULT 0,
  low_stock REAL,
  ${ts}
);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES owners(id),
  pet_id TEXT REFERENCES pets(id),
  visit_id TEXT,
  number TEXT NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID','PARTIAL','PAID','VOID')),
  created_by TEXT REFERENCES users(id),
  notes TEXT,
  ${ts}
);
CREATE INDEX invoices_owner_status ON invoices(owner_id, status);

CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  price_item_id TEXT REFERENCES price_items(id),
  description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  ${ts}
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('CASH','INSTAPAY','CARD','OTHER')),
  paid_at TEXT NOT NULL,
  received_by TEXT REFERENCES users(id),
  reference TEXT,
  ${ts}
);

CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  vet_id TEXT REFERENCES users(id),
  visited_at TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (${visitType})),
  complaint TEXT,
  weight_kg REAL,
  temperature_c REAL,
  diagnosis TEXT,
  treatment_notes TEXT,
  follow_up_at TEXT,
  invoice_id TEXT REFERENCES invoices(id),
  ${visitIntake},
  ${visitExam},
  ${ts}
);
CREATE INDEX visits_pet_date ON visits(pet_id, visited_at DESC);
CREATE INDEX visits_stage ON visits(stage);

CREATE TABLE prescriptions (
  id TEXT PRIMARY KEY,
  visit_id TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  drug TEXT NOT NULL,
  dose TEXT,
  frequency TEXT,
  duration_days INTEGER,
  instructions TEXT,
  ${ts}
);

CREATE TABLE vaccine_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  species TEXT NOT NULL,
  interval_days INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  ${ts}
);

CREATE TABLE vaccinations (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  vaccine_type_id TEXT NOT NULL REFERENCES vaccine_types(id),
  administered_at TEXT NOT NULL,
  next_due_at TEXT,
  batch_no TEXT,
  reminder_sent_at TEXT,
  ${ts}
);
CREATE INDEX vaccinations_next_due ON vaccinations(next_due_at);
CREATE INDEX vaccinations_latest ON vaccinations(pet_id, vaccine_type_id, administered_at DESC);

${appointmentsTable('appointments')}
CREATE INDEX appointments_scheduled ON appointments(scheduled_at);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  pet_id TEXT NOT NULL REFERENCES pets(id),
  visit_id TEXT REFERENCES visits(id),
  kind TEXT NOT NULL CHECK (kind IN ('LAB','XRAY','PHOTO','DOCUMENT','OTHER')),
  file_url TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT,
  size_bytes INTEGER,
  uploaded_by TEXT REFERENCES users(id),
  ${ts}
);
${chartMarks}

CREATE TABLE attachment_blobs (
  attachment_id TEXT PRIMARY KEY REFERENCES attachments(id),
  data BLOB NOT NULL
);

CREATE TABLE clinic_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name_en TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  logo_url TEXT,
  phone TEXT,
  whatsapp TEXT,
  address TEXT,
  currency TEXT NOT NULL DEFAULT 'EGP',
  locale_default TEXT NOT NULL DEFAULT 'ar',
  receipt_footer TEXT,
  online_booking INTEGER NOT NULL DEFAULT 0,
  working_hours TEXT,
  ${ts}
);

${helpVideos}

${calcTables}
${stockTable}
${stockBatchCols}
${expensesTable}
${labResultsTable}
${consentsTable('consents')}
CREATE INDEX consents_pet ON consents(pet_id);
${wardTables}
${requestTables}
${requestPdfCols}
${foundTables}
${v13Cols}
${v14Cols}
${packageTables}
${supplierTables}
${waTables}
${v22Cols}

-- Cloud sync (docs/CLOUD-PLAN.md). Triggers (src/sync/local.ts) record every write here while sync is on.
CREATE TABLE sync_outbox (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  tbl TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')),
  old_row TEXT,
  new_row TEXT,
  at TEXT NOT NULL,
  user_id TEXT
);
CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  table_name TEXT NOT NULL,
  record_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('CREATE','UPDATE','DELETE','LOGIN')),
  diff TEXT,
  at TEXT NOT NULL
);
CREATE INDEX audit_at ON audit_log(at);
`;

/** SQL that upgrades an older database to the current SCHEMA_VERSION, keyed by the version it produces. */
/** A step is SQL, or a function for changes SQL alone can't express (v23: rebuild a table to widen a CHECK). */
export type Migration = string | ((d: Database) => void);

/**
 * SQLite can't change a CHECK in place: rebuild the table (SQLite's own 12-step recipe, foreign keys are off during
 * migrations). Works from the table's current definition, so columns added by ALTER on older installs are kept in
 * their order; indexes are re-created. Does nothing if `fix` leaves the definition as it is (already widened).
 */
function widenCheck(d: Database, table: string, fix: (sql: string) => string) {
  const one = (q: string) => d.exec(q)[0]?.values ?? [];
  const sql = String(one(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`)[0]?.[0] ?? '');
  const fixed = fix(sql);
  if (!sql || fixed === sql) return;
  const indexes = one(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' AND sql IS NOT NULL`).map((r) => String(r[0]));
  const cols = one(`PRAGMA table_info(${table})`).map((r) => String(r[1])).join(', ');
  d.run(fixed.replace(/^CREATE TABLE (IF NOT EXISTS )?"?\w+"?/, `CREATE TABLE ${table}_rebuilt`));
  d.run(`INSERT INTO ${table}_rebuilt (${cols}) SELECT ${cols} FROM ${table}`);
  d.run(`DROP TABLE ${table}`);
  d.run(`ALTER TABLE ${table}_rebuilt RENAME TO ${table}`);
  for (const i of indexes) d.run(i);
}

export const MIGRATIONS: Record<number, Migration> = {
  // v2 (4 Nov 2026): roles become ADMIN / DOCTOR / ASSISTANT (VET → ADMIN), and the sync tables appear.
  2: `
    CREATE TABLE users_v2 (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN','DOCTOR','ASSISTANT')),
      locale TEXT NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en')),
      is_active INTEGER NOT NULL DEFAULT 1,
      ${ts}
    );
    INSERT INTO users_v2 (id, name, email, password_hash, role, locale, is_active, created_at, updated_at)
      SELECT id, name, email, password_hash, CASE role WHEN 'VET' THEN 'ADMIN' ELSE role END, locale, is_active, created_at, updated_at FROM users;
    DROP TABLE users;
    ALTER TABLE users_v2 RENAME TO users;
    CREATE TABLE IF NOT EXISTS sync_outbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL,
      op TEXT NOT NULL CHECK (op IN ('upsert','delete')), old_row TEXT, new_row TEXT, at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT);
  `,
  // v3 (5 Nov 2026): per-user notification choices — comma-separated kinds the user turned off.
  3: `ALTER TABLE users ADD COLUMN notify_off TEXT;`,
  // v4 (5 Nov 2026, Phase 5): pre-diagnosis on visits, and "must change password at next sign-in".
  4: `
    ${visitIntake.split(',\n').map((c) => `ALTER TABLE visits ADD COLUMN ${c.trim()};`).join('\n')}
    CREATE INDEX IF NOT EXISTS visits_stage ON visits(stage);
    ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
  `,
  // v5 (5 Nov 2026, Phase 2): each queued change remembers who made it, so it is sent under that person's sign-in.
  5: `ALTER TABLE sync_outbox ADD COLUMN user_id TEXT;`,
  // v6 (6 Nov 2026): patient alerts on the pet (aggressive, allergy…), shown in the queue, pre-diagnosis and visit.
  6: `
    ALTER TABLE pets ADD COLUMN alert_flags TEXT;
    ALTER TABLE pets ADD COLUMN alert_note TEXT;
  `,
  // v7 (6 Nov 2026): the drug list for the dose calculator, and treatment templates.
  7: calcTables,
  // v8 (6 Nov 2026): stock — tracked price items and the stock movement log.
  8: `
    ALTER TABLE price_items ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE price_items ADD COLUMN low_stock REAL;
    ${stockTable}
  `,
  // v9 (7 Nov 2026): "not seen in a while" list — when the owner was last sent the check-up reminder.
  9: `ALTER TABLE pets ADD COLUMN recall_sent_at TEXT;`,
  // v10 (7 Nov 2026): stock batch + expiry, clinic expenses.
  10: `
    ${stockBatchCols}
    ${expensesTable}
  `,
  // v11 (7 Nov 2026): lab results, signed consent forms.
  11: clinicalDocs,
  // v12 (7 Nov 2026): in-patient board.
  12: wardTables,
  // v13 (7 Nov 2026): drug counts, owner instructions on templates.
  13: v13Cols,
  // v14 (10 Nov 2026): several roles per person.
  14: v14Cols,
  // v15 (14 Nov 2026, owner page): the owner's page. The secret part of the link in the owner's QR code; NULL = no page.
  15: `ALTER TABLE owners ADD COLUMN portal_token TEXT;`,
  // v16 (14 Nov 2026): customer ID (AC-00001), searchable and on every document. Given by the clinic server while
  // linked (TMP-… until synced, like invoice numbers), by this device otherwise (src/db/core.ts ownerCode).
  16: `ALTER TABLE owners ADD COLUMN code TEXT;
    CREATE INDEX IF NOT EXISTS owners_code ON owners(code);`,
  // v17 (14 Nov 2026): saved X-ray and lab requests.
  17: requestTables,
  // v18 (14 Nov 2026): collar tags and lost & found.
  18: `ALTER TABLE pets ADD COLUMN tag_token TEXT;
    ${foundTables}`,
  // v19 (14 Nov 2026): physical examination on visits (blood pressure, mucous membranes, eyes, skin and coat, glands,
  // anal glands, nails, fleas / ticks).
  19: visitExam.split(',\n').map((c) => `ALTER TABLE visits ADD COLUMN ${c.trim()};`).join('\n'),
  // v20 (14 Nov 2026): a saved X-ray / lab request keeps its PDF (an attachment, so it reaches the clinic server and the
  // owner's page) and what it was made from (items, other tests, notes), to make a new one when the vet changes them.
  20: requestPdfCols,
  // v21 (19 Nov 2026, change request): Dental and Vision tabs — eye colour on the pet, and the vet's chart findings.
  21: `
    ALTER TABLE pets ADD COLUMN eye_color TEXT;
    ${chartMarks}
  `,
  // v22 (16 Nov 2026, change requests; numbered after Dental & Vision): prepaid packages, supplier purchases,
  // automatic WhatsApp reminders.
  22: `${packageTables}
${supplierTables}
${waTables}
${v22Cols}`,
  // v23 (20 Nov 2026, change request): the Body tab — Hamster and Turtle become species, and charts get 'BODY'.
  23: (d) => {
    widenCheck(d, 'pets', (s) => (s.includes("'HAMSTER'") ? s : s.replace("'REPTILE','OTHER'", "'REPTILE','HAMSTER','TURTLE','OTHER'")));
    widenCheck(d, 'pet_chart_marks', (s) => (s.includes("'BODY'") ? s : s.replace("'DENTAL','VISION'", "'DENTAL','VISION','BODY'")));
  },
  // v24 (20 Nov 2026, change request): the lab extranet — LAB accounts (web sign-in on the clinic server only, never the
  // app), the lab's name on the account, and each result's scanned report (attachment) and the request it answers.
  24: (d) => {
    widenCheck(d, 'users', (s) => (s.includes("'LAB'") ? s : s.replace("'ADMIN','DOCTOR','ASSISTANT'", "'ADMIN','DOCTOR','ASSISTANT','LAB'")));
    const cols = (t: string) => (d.exec(`PRAGMA table_info(${t})`)[0]?.values ?? []).map((r) => String(r[1]));
    if (!cols('users').includes('lab_name')) d.run('ALTER TABLE users ADD COLUMN lab_name TEXT');
    if (!cols('lab_results').includes('attachment_id')) d.run('ALTER TABLE lab_results ADD COLUMN attachment_id TEXT');
    if (!cols('lab_results').includes('request_id')) d.run('ALTER TABLE lab_results ADD COLUMN request_id TEXT');
  },
  // v25 (25 Nov 2026, change request): guest appointments (no owner/pet yet) and the public booking page for people
  // with no owner page. SQLite can't drop NOT NULL or change a CHECK in place, so appointments is rebuilt (sync
  // triggers are recreated after every migration).
  25: `
    ${appointmentsTable('appointments_v25')}
    INSERT INTO appointments_v25 (id, pet_id, owner_id, scheduled_at, duration_min, type, status, notes, visit_id, reminder_sent_at, created_at, updated_at)
      SELECT id, pet_id, owner_id, scheduled_at, duration_min, type, status, notes, visit_id, reminder_sent_at, created_at, updated_at FROM appointments;
    DROP TABLE appointments;
    ALTER TABLE appointments_v25 RENAME TO appointments;
    CREATE INDEX appointments_scheduled ON appointments(scheduled_at);
    ALTER TABLE clinic_settings ADD COLUMN online_booking INTEGER NOT NULL DEFAULT 0;
  `,
  // v26 (27 Nov 2026, change request): consent forms sent to the owner to sign at home and send back (on WhatsApp or
  // their page). The signature columns may now be empty, so consents is rebuilt; every form signed so far is SIGNED
  // on screen.
  26: `
    ${consentsTable('consents_v26')}
    INSERT INTO consents_v26 (id, pet_id, visit_id, procedure, anaesthesia, estimate, notes, signer_name, signature, signed_at, user_id, status, method, sent_at, created_at, updated_at)
      SELECT id, pet_id, visit_id, procedure, anaesthesia, estimate, notes, signer_name, signature, signed_at, user_id, 'SIGNED', 'SCREEN', signed_at, created_at, updated_at FROM consents;
    DROP TABLE consents;
    ALTER TABLE consents_v26 RENAME TO consents;
    CREATE INDEX consents_pet ON consents(pet_id);
  `,
  // v27 (28 Nov 2026, change request): profile cards for the staff chat. The chat itself lives on the clinic server.
  27: userCard.split(',\n').map((c) => `ALTER TABLE users ADD COLUMN ${c.trim()};`).join('\n'),
  // v28 (28 Nov 2026, change request): who answers when an owner calls the clinic from their page (the Admin ticks it).
  28: `ALTER TABLE users ADD COLUMN answers_calls INTEGER NOT NULL DEFAULT 0;`,
  // v29 (15 Dec 2026, change request): the Admin sets the working days and hours; "How to use" videos.
  29: `
    ALTER TABLE clinic_settings ADD COLUMN working_hours TEXT;
    ${helpVideos}
  `,
};

/** Tables included in the one-click export, in dependency order. */
export const EXPORT_TABLES = [
  'clinic_settings', 'users', 'owners', 'pets', 'visits', 'prescriptions', 'vaccine_types', 'vaccinations',
  'appointments', 'attachments', 'price_items', 'invoices', 'invoice_items', 'payments', 'drugs', 'treatment_templates', 'stock_moves', 'expenses', 'lab_results', 'consents', 'admissions', 'care_tasks', 'test_requests', 'found_reports', 'pet_chart_marks',
  'package_types', 'pet_packages', 'package_uses', 'suppliers', 'purchases', 'purchase_items', 'supplier_payments', 'wa_messages', 'help_videos', 'audit_log',
] as const;

/** Tables shared through the clinic server: every export table. attachment_blobs and video files sync separately. */
export const SYNC_TABLES: readonly string[] = EXPORT_TABLES;
