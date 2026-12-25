// The owner's page (Phase 6, docs/CLOUD-PLAN.md). Each owner can have a private link, printed as a QR code:
//   GET /o/<token>                 the page (server/portal-page.mjs: Arabic / English, phone first, prints cleanly)
//   GET /o/<token>/manifest.webmanifest   so the owner can add the page to their home screen
//   GET /o/<token>/data            what the page shows, as JSON
//   GET /o/<token>/live            Server-Sent Events: "changed" whenever the clinic's records change
//   GET /o/<token>/calendar.ics    calendar feed: upcoming appointments + vaccination due dates (subscribe once)
//   GET /o/<token>/a/<id>.ics      one appointment, for "add to calendar"
//   GET /o/<token>/doc/consent/<id>  a consent form the clinic sent to sign at home (schema v26), to print / save as PDF
//   POST /o/<token>/consent/<id>/upload  the signed copy (photo or PDF) → the clinic checks it
// The token (owners.portal_token, 128 random bits, made on a clinic device) is the only key: no owner login.
// Staff can replace it (old QR stops working) or switch it off. Only what an owner should see leaves the server:
// diagnoses (Dr. Waleed, 14 Nov), never staff notes, treatment notes, national ID, money, or other owners' data.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageHtml } from './portal-page.mjs';
import { fileBytes, saveFile } from './files.mjs';
import { clinicAddress, siteFor } from './clinic.mjs';
import { publicHours, slotsFor, bookSlot, ownerCallsOpenNow, ownerCallsHoursOnly, weekFor } from './booking.mjs';
import { consentSheet, docPageHtml, prescriptionSheet, requestSheet } from './doc-page.mjs';
import { createConsentNotifications } from './notify.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;
const TZ = 'Africa/Cairo';

// UI text lives in src/i18n (CLAUDE.md: never hard-code UI text); the page gets the parts it needs.
function loadText() {
  // Lab test names stay in English, as on the clinic's request sheet (src/lib/lab-tests.json).
  const labTests = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'lib', 'lab-tests.json'), 'utf8')).groups
    .flatMap((g) => g.tests.map((x) => [x.key, x.label])));
  const pick = (d) => ({
    ...d.portal.page, species: d.species, sex: d.sex, visitType: d.visitType, petStatus: d.petStatus, ageValue: d.pets.ageValue,
    xray: { region: d.xray.region, view: d.xray.view, opt: d.xray.opt, left: d.xray.left, right: d.xray.right, title: d.xray.title },
    labReq: { title: d.labReq.title }, labTests, credits: d.howto.credits, creditsHint: d.howto.creditsHint,
  });
  const read = (l) => JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'i18n', `${l}.json`), 'utf8'));
  return { ar: pick(read('ar')), en: pick(read('en')) };
}
const TEXT = loadText();
const CREDITS = JSON.parse(fs.readFileSync(path.join(here, '..', 'src', 'lib', 'photo-credits.json'), 'utf8'));

// ---------------------------------------------------------------- data
/** The owner whose page link this is (active owners only), or null. Also used by "Call the clinic" (server/index.mjs). */
export async function findOwner(pool, token) {
  if (!TOKEN.test(token)) return null;
  const r = (await pool.query("SELECT clinic_id, id, data FROM rows WHERE tbl = 'owners' AND data->>'portal_token' = $1 AND NOT deleted LIMIT 1", [token])).rows[0];
  // An archived owner's page is off until they are active again.
  if (!r || r.data.portal_token !== token || (r.data.status ?? 'ACTIVE') !== 'ACTIVE') return null;
  return r;
}

/** Is anyone set to answer customer calls (Settings → Users → "Answers customer calls")? */
async function hasAnswerers(pool, clinicId) {
  return (await pool.query(
    "SELECT 1 FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND COALESCE((data->>'is_active')::int, 0) = 1 AND COALESCE((data->>'answers_calls')::int, 0) = 1 AND COALESCE(data->>'role', '') <> 'LAB' LIMIT 1",
    [clinicId],
  )).rowCount > 0;
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
function labDays(rows) {
  const days = new Map();
  for (const r of [...rows].sort((a, b) => byText('taken_at')(b, a) || byText('panel')(a, b) || byText('created_at')(a, b))) {
    const key = String(r.taken_at);
    if (!days.has(key)) days.set(key, { date: key, items: [] });
    const value = num(r.value);
    const lo = num(r.ref_low);
    const hi = num(r.ref_high);
    days.get(key).items.push({
      panel: r.panel ?? null, analyte: r.analyte, value, value_text: r.value_text ?? null, unit: r.unit ?? null, ref_low: lo, ref_high: hi,
      flag: value == null ? null : hi != null && value > hi ? 'H' : lo != null && value < lo ? 'L' : null,
    });
  }
  return [...days.values()];
}
const imageOnly = (v) => (typeof v === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(v) ? v : null);
const byText = (k) => (a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? ''));

/** Everything the owner's page shows, from the clinic server's copy of the records. */
export async function ownerPageData(pool, owner) {
  const cid = owner.clinic_id;
  const rows = async (sql, params) => (await pool.query(sql, params)).rows.map((x) => x.data);
  const forPets = (tbl, ids) => (ids.length
    ? rows(`SELECT data FROM rows WHERE clinic_id = $1 AND tbl = '${tbl}' AND data->>'pet_id' = ANY($2::text[]) AND NOT deleted`, [cid, ids])
    : []);
  const settings = (await rows("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'clinic_settings' AND NOT deleted LIMIT 1", [cid]))[0] ?? {};
  const pets = await rows("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'pets' AND data->>'owner_id' = $2 AND NOT deleted", [cid, String(owner.id)]);
  const petIds = pets.map((p) => String(p.id));
  const [visitsAll, vaccinations, appointments, labRows, requestRows, files, consentRows] = await Promise.all([
    forPets('visits', petIds), forPets('vaccinations', petIds), forPets('appointments', petIds), forPets('lab_results', petIds),
    forPets('test_requests', petIds), forPets('attachments', petIds), forPets('consents', petIds),
  ]);
  // Consent forms the clinic put on this page to sign at home (schema v26); cancelled ones are taken off.
  const consents = consentRows.filter((c) => Number(c.on_page) === 1 && c.status && c.status !== 'CANCELLED');
  // Lost & found (schema v18): someone scanned one of this owner's collar tags and pressed Alert; shown until the clinic
  // marks it handled (and for 30 days at most).
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const found = petIds.length
    ? (await pool.query("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'found_reports' AND NOT deleted AND data->>'pet_id' = ANY($2::text[]) AND data->>'status' = 'NEW' AND data->>'reported_at' > $3", [cid, petIds, since])).rows.map((r) => r.data)
    : [];
  // X-ray images and lab result files whose bytes are on the server's volume (one still on the laptop that added it waits
  // for its upload). Other files (documents, photos) stay with the clinic.
  const xrayFiles = files.filter((a) => a.kind === 'XRAY' || a.kind === 'LAB');
  // A saved request's PDF (schema v20, made by the clinic's device from the printed sheet), to download.
  const pdfIds = new Set([...requestRows.map((r) => r.pdf_id), ...consents.flatMap((c) => [c.pdf_id, c.signed_file_id])].filter(Boolean).map(String));
  const pdfFiles = files.filter((a) => pdfIds.has(String(a.id)));
  const wanted = [...xrayFiles, ...pdfFiles].map((a) => String(a.id));
  const onServer = new Set(wanted.length
    ? (await pool.query('SELECT id FROM files WHERE clinic_id = $1 AND id = ANY($2::text[])', [cid, wanted])).rows.map((r) => r.id)
    : []);
  const pdfName = new Map(pdfFiles.map((a) => [String(a.id), a.file_name]));
  // A visit still in the vet's queue isn't finished: its prescriptions appear once the vet saves it.
  const visits = visitsAll.filter((v) => (v.stage ?? 'DONE') === 'DONE');
  const visitIds = visits.map((v) => String(v.id));
  const rx = visitIds.length
    ? await rows("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'prescriptions' AND data->>'visit_id' = ANY($2::text[]) AND NOT deleted", [cid, visitIds])
    : [];
  const vaccineTypes = new Map((await rows("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'vaccine_types' AND NOT deleted", [cid])).map((t) => [String(t.id), t.name]));
  const vetIds = [...new Set([...visits.map((v) => v.vet_id), ...requestRows.map((r) => r.requested_by)].filter(Boolean).map(String))];
  const vets = new Map(vetIds.length
    ? (await pool.query("SELECT id, data->>'name' AS name FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND id = ANY($2::text[])", [cid, vetIds])).rows.map((u) => [u.id, u.name])
    : []);
  const petName = new Map(pets.map((p) => [String(p.id), p.name]));

  // Latest vaccination per (pet, vaccine), as on the clinic's dashboard.
  const latest = new Map();
  for (const x of [...vaccinations].sort((a, b) => byText('administered_at')(b, a) || byText('created_at')(b, a))) {
    const k = `${x.pet_id}|${x.vaccine_type_id}`;
    if (!latest.has(k)) latest.set(k, x);
  }
  const weightOf = (petId) => visits
    .filter((v) => String(v.pet_id) === petId && v.weight_kg != null)
    .sort(byText('visited_at')).pop();

  const status = (p) => (p.status === 'ACTIVE' ? 0 : 1);
  const now = Date.now();
  const data = {
    clinic: {
      name_ar: settings.name_ar ?? null, name_en: settings.name_en ?? null, phone: settings.phone ?? null, whatsapp: settings.whatsapp ?? null,
      address: clinicAddress(settings.address), logo: imageOnly(settings.logo_url), locale: settings.locale_default === 'en' ? 'en' : 'ar',
    },
    // "Call the clinic" over the internet (28 Nov 2026): shown when the Admin chose who answers; open in opening hours only.
    call: await (async () => {
      const { days, from, to, week } = publicHours(await weekFor(pool, cid)); // also refreshes the hours ownerCallsOpenNow uses
      return { enabled: await hasAnswerers(pool, cid), open: ownerCallsOpenNow(Date.now(), cid), anyTime: !ownerCallsHoursOnly(), days, from, to, week };
    })(),
    owner: { code: typeof owner.data.code === 'string' && /^AC-\d+$/.test(owner.data.code) ? owner.data.code : null, full_name: owner.data.full_name, phone: owner.data.phone, whatsapp: owner.data.whatsapp ?? null, email: owner.data.email ?? null, address: owner.data.address ?? null },
    pets: [...pets].sort((a, b) => status(a) - status(b) || byText('name')(a, b)).map((p) => {
      const w = weightOf(String(p.id));
      return {
        id: String(p.id), name: p.name, species: p.species, breed: p.breed ?? null, sex: p.sex, is_neutered: Number(p.is_neutered) === 1,
        date_of_birth: p.date_of_birth ?? null, dob_is_estimate: Number(p.dob_is_estimate) === 1, color: p.color ?? null, microchip_no: p.microchip_no ?? null,
        photo: imageOnly(p.photo_url), status: p.status,
        weight: w ? { kg: Number(w.weight_kg), at: w.visited_at } : null,
        // Lab results by test day, newest first, flagged high / low against the range the clinic recorded.
        labs: labDays(labRows.filter((r) => String(r.pet_id) === String(p.id))),
        tag: !!p.tag_token,
        weights: visits.filter((v) => String(v.pet_id) === String(p.id) && v.weight_kg != null).sort(byText('visited_at')).map((v) => ({ at: v.visited_at, kg: Number(v.weight_kg) })),
        // Finished visits with what the vet found (diagnosis only: complaint and treatment notes stay with the clinic).
        visits: visits.filter((v) => String(v.pet_id) === String(p.id)).sort((a, b) => byText('visited_at')(b, a))
          .map((v) => ({ visited_at: v.visited_at, type: v.type, diagnosis: v.diagnosis ?? null, vet_name: v.vet_id ? vets.get(String(v.vet_id)) ?? null : null })),
        vaccinations: [...latest.values()].filter((x) => String(x.pet_id) === String(p.id))
          .map((x) => ({ name: vaccineTypes.get(String(x.vaccine_type_id)) ?? '—', administered_at: x.administered_at, next_due_at: x.next_due_at ?? null }))
          .sort((a, b) => byText('next_due_at')(a, b)),
      };
    }),
    appointments: appointments
      .filter((a) => a.status === 'SCHEDULED' && Date.parse(a.scheduled_at) + (Number(a.duration_min) || 20) * 60_000 > now)
      .sort(byText('scheduled_at'))
      .map((a) => ({ id: String(a.id), pet_id: String(a.pet_id), pet_name: petName.get(String(a.pet_id)) ?? '', scheduled_at: a.scheduled_at, duration_min: Number(a.duration_min) || 20, type: a.type })),
    found: found.sort((a, b) => byText('reported_at')(b, a)).map((f) => ({
      id: String(f.id), pet_id: String(f.pet_id), pet_name: petName.get(String(f.pet_id)) ?? '', at: f.reported_at,
      lat: f.lat ?? null, lng: f.lng ?? null, accuracy_m: f.accuracy_m ?? null, finder_name: f.finder_name ?? null, finder_phone: f.finder_phone ?? null, message: f.message ?? null,
    })),
    // X-ray and lab requests the vet gave (cancelled ones left out), newest first; items are keys the page labels.
    requests: requestRows
      .filter((r) => r.status !== 'CANCELLED')
      .sort((a, b) => byText('requested_at')(b, a))
      .map((r) => ({
        id: String(r.id), pet_id: String(r.pet_id), pet_name: petName.get(String(r.pet_id)) ?? '', kind: r.kind, status: r.status, requested_at: r.requested_at,
        items: String(r.items ?? '').split(',').filter(Boolean), other: r.other ?? null, notes: r.notes ?? null,
        pdf: r.pdf_id && onServer.has(String(r.pdf_id)) ? String(r.pdf_id) : null, pdf_name: r.pdf_id ? pdfName.get(String(r.pdf_id)) ?? null : null,
        by: r.requested_by ? vets.get(String(r.requested_by)) ?? null : null,
      })),
    xrays: xrayFiles
      .filter((a) => onServer.has(String(a.id)))
      .sort((a, b) => byText('created_at')(b, a))
      .map((a) => ({
        id: String(a.id), pet_id: String(a.pet_id), pet_name: petName.get(String(a.pet_id)) ?? '', at: a.created_at, file_name: a.file_name, kind: a.kind,
        image: /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.mime_type ?? '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.file_name ?? ''),
      })),
    // Consent forms to sign at home: the form (the clinic's PDF once its bytes are here, else the page to print) and,
    // once the owner or the clinic uploaded it, the signed copy.
    consents: consents
      .sort((a, b) => byText('sent_at')(b, a))
      .map((c) => {
        const signed = c.signed_file_id && onServer.has(String(c.signed_file_id)) ? String(c.signed_file_id) : null;
        const signedName = signed ? pdfName.get(signed) ?? null : null;
        return {
          id: String(c.id), pet_id: String(c.pet_id), pet_name: petName.get(String(c.pet_id)) ?? '', procedure: c.procedure, anaesthesia: Number(c.anaesthesia) === 1,
          // form_notes: the vet's instructions printed on the form (fasting…), not staff notes.
          estimate: num(c.estimate), form_notes: c.notes ?? null, status: c.status, sent_at: c.sent_at ?? c.created_at, signed_at: c.signed_at ?? null,
          pdf: c.pdf_id && onServer.has(String(c.pdf_id)) ? String(c.pdf_id) : null, pdf_name: c.pdf_id ? pdfName.get(String(c.pdf_id)) ?? null : null,
          signed_file: signed, signed_file_name: signedName,
          signed_image: !!signedName && /\.(png|jpe?g|webp)$/i.test(signedName),
        };
      }),
    prescriptions: visits
      .map((v) => ({
        visit_id: String(v.id), pet_id: String(v.pet_id), pet_name: petName.get(String(v.pet_id)) ?? '', visited_at: v.visited_at, type: v.type, diagnosis: v.diagnosis ?? null,
        // For the printable prescription (server/doc-page.mjs): the weight on the day and the next visit.
        weight_kg: v.weight_kg != null ? Number(v.weight_kg) : null, follow_up_at: v.follow_up_at ?? null,
        vet_name: v.vet_id ? vets.get(String(v.vet_id)) ?? null : null,
        items: rx.filter((r) => String(r.visit_id) === String(v.id)).sort(byText('created_at'))
          .map((r) => ({ drug: r.drug, dose: r.dose ?? null, frequency: r.frequency ?? null, duration_days: r.duration_days ?? null, instructions: r.instructions ?? null })),
      }))
      .filter((v) => v.items.length)
      .sort((a, b) => byText('visited_at')(b, a)),
  };
  return { ...data, version: crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 16), at: new Date().toISOString() };
}

// ---------------------------------------------------------------- calendar (RFC 5545)
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDay = (d) => d.replace(/-/g, '');
/** Lines longer than 75 bytes are folded (UTF-8 safe: Arabic names are 2 bytes a letter). */
function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
function nextDay(d) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
function calendar(name, events) {
  const stamp = icsTime(new Date().toISOString());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Animal Care Clinic//Owner page//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`);
    if (e.day) lines.push(`DTSTART;VALUE=DATE:${icsDay(e.day)}`, `DTEND;VALUE=DATE:${icsDay(nextDay(e.day))}`);
    else lines.push(`DTSTART:${icsTime(e.start)}`, `DTEND:${icsTime(e.end)}`);
    lines.push(`SUMMARY:${icsText(e.summary)}`);
    if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`);
    if (!e.day) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT2H', `DESCRIPTION:${icsText(e.summary)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
const fill = (s, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v ?? '')), s);
function appointmentEvent(d, a, T) {
  const clinic = (d.clinic.locale === 'en' ? d.clinic.name_en : d.clinic.name_ar) || d.clinic.name_en || '';
  const start = new Date(a.scheduled_at);
  return {
    uid: `appt-${a.id}@animal-care-clinic`,
    start: start.toISOString(),
    end: new Date(start.getTime() + a.duration_min * 60_000).toISOString(),
    summary: fill(T.eventTitle, { pet: a.pet_name, type: T.visitType[a.type] ?? a.type, clinic }),
    location: [clinic, d.clinic.address].filter(Boolean).join(', '),
    // Phone, and directions to the clinic (the address is the event's location too).
    description: [[d.clinic.phone, d.clinic.whatsapp].filter(Boolean).filter((v, i, xs) => xs.indexOf(v) === i).join(' · '),
      d.clinic.address ? fill(T.directionsIcs, { url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(d.clinic.address)}` }) : ''].filter(Boolean).join('\n'),
  };
}
function feedEvents(d, T) {
  const events = d.appointments.map((a) => appointmentEvent(d, a, T));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  for (const p of d.pets.filter((x) => x.status === 'ACTIVE')) {
    for (const v of p.vaccinations) {
      if (!v.next_due_at || v.next_due_at < today) continue;
      events.push({ uid: `vacc-${p.id}-${crypto.createHash('sha1').update(v.name).digest('hex').slice(0, 8)}-${v.next_due_at}@animal-care-clinic`, day: v.next_due_at, summary: fill(T.vaccineDue, { pet: p.name, vaccine: v.name }) });
    }
  }
  return events;
}

// ---------------------------------------------------------------- live
const listeners = new Map(); // clinicId -> Set<res>
const MAX_LISTENERS = 500;
/** The clinic's records changed (a device pushed, a backup was restored): open owner pages fetch again. */
export function ownerPagesChanged(clinicId) {
  for (const res of listeners.get(String(clinicId)) || []) res.write('data: changed\n\n');
}
setInterval(() => {
  for (const set of listeners.values()) for (const res of set) res.write(': keep-alive\n\n');
}, 25_000).unref();

// Wrong links: a brake per address, so nobody can try link after link (they are unguessable anyway).
const misses = new Map();
function tooManyMisses(ip) {
  const list = (misses.get(ip) || []).filter((t) => Date.now() - t < 10 * 60_000);
  misses.set(ip, list);
  return list.length >= 30;
}

// ---------------------------------------------------------------- routes
const fontDir = path.join(here, '..', 'node_modules', '@fontsource', 'ibm-plex-sans-arabic', 'files');
const FONTS = new Set(['arabic-400', 'arabic-600', 'latin-400', 'latin-600']);
const baseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };

/** Handles /o/…, /o-font/… and /o-img/…; returns false for anything else. */
export async function handleOwnerPage(pool, req, res, url, hooks = {}) {
  const p = url.pathname;
  const font = /^\/o-font\/([a-z]+-\d00)\.woff2$/.exec(p);
  if (font && FONTS.has(font[1])) {
    const file = path.join(fontDir, `ibm-plex-sans-arabic-${font[1]}-normal.woff2`);
    if (!fs.existsSync(file)) return notFound(res);
    res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable' });
    fs.createReadStream(file).pipe(res);
    return true;
  }
  // The animals' photographs (src/assets/animals, the same as in the app; credits on My details).
  const img = /^\/o-img\/(group|dog|cat|rabbit|bird|reptile|turtle|hamster)\.webp$/.exec(p);
  if (img) {
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=604800', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(path.join(here, '..', 'src', 'assets', 'animals', `${img[1]}.webp`)).pipe(res);
    return true;
  }
  const m = /^\/o\/([^/]+)(\/data|\/live|\/calendar\.ics|\/manifest\.webmanifest|\/a\/([^/]+)\.ics|\/f\/([^/]+)|\/doc\/(rx|req|consent)\/([^/]+)|\/slots|\/book|\/consent\/([^/]+)\/upload)?\/?$/.exec(p);
  if (!m) return false;
  const posting = req.method === 'POST' && (m[2] === '/book' || m[7] != null);
  if (req.method !== 'GET' && req.method !== 'HEAD' && !posting) return notFound(res);
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  if (tooManyMisses(ip)) {
    res.writeHead(429, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '600' });
    res.end('Too many tries. Wait a few minutes.');
    return true;
  }
  const token = decodeURIComponent(m[1]);
  const sub = m[2] ?? '';
  const owner = await findOwner(pool, token);
  if (!owner) {
    misses.get(ip).push(Date.now());
    if (sub === '') return page(res, null, 404, null);
    return notFound(res);
  }
  if (sub === '') return page(res, owner, 200, token);
  if (sub === '/live') return live(req, res, owner);
  // Online booking (server/booking.mjs): the opening times as free / booked, and booking one.
  if (sub === '/slots' && req.method === 'GET') {
    res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(await slotsFor(pool, owner.clinic_id)));
    return true;
  }
  if (sub === '/book') {
    if (!posting) return notFound(res);
    let input;
    try {
      input = await readJson(req);
    } catch {
      res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'bad request' }));
      return true;
    }
    const loc = (await pool.query("SELECT data->>'locale_default' l FROM rows WHERE clinic_id = $1 AND tbl = 'clinic_settings' AND NOT deleted LIMIT 1", [owner.clinic_id])).rows[0]?.l === 'en' ? 'en' : 'ar';
    const r = await bookSlot(pool, owner, { ...input, label: TEXT[loc].bookedOnlineNote });
    if (r.status === 200) hooks.afterBooking?.(owner.clinic_id, r.notifications ?? []);
    res.writeHead(r.status, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(r.body));
    return true;
  }
  // The signed copy of a consent form (schema v26): a photo or PDF, stored like any clinic file; the clinic checks it.
  if (m[7] != null) {
    if (!posting) return notFound(res);
    if (tooManyUploads(ip, token)) {
      res.writeHead(429, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '3600' });
      res.end(JSON.stringify({ error: 'too_many' }));
      return true;
    }
    let input;
    try {
      input = await readJson(req, Math.ceil(OWNER_UPLOAD_MAX * 1.37) + 4096);
    } catch (e) {
      res.writeHead(/too large/.test(e.message) ? 413 : 400, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: /too large/.test(e.message) ? 'file_too_large' : 'bad request' }));
      return true;
    }
    const r = await uploadSignedConsent(pool, owner, decodeURIComponent(m[7]), input);
    if (r.status === 200) hooks.afterConsent?.(owner.clinic_id, r.notifications ?? [], r.body.attachment_id);
    res.writeHead(r.status, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(r.body));
    return true;
  }
  const d = await ownerPageData(pool, owner);
  // An X-ray image of one of this owner's pets (only those listed in their data), from the server's volume.
  if (sub.startsWith('/f/')) {
    const fid = decodeURIComponent(m[4]);
    const x = d.xrays.find((f) => f.id === fid)
      ?? (d.requests || []).filter((r) => r.pdf === fid).map((r) => ({ id: r.pdf, file_name: r.pdf_name || 'request.pdf' }))[0]
      ?? d.consents.filter((c) => c.pdf === fid).map((c) => ({ id: c.pdf, file_name: c.pdf_name || 'consent.pdf' }))[0]
      ?? d.consents.filter((c) => c.signed_file === fid).map((c) => ({ id: c.signed_file, file_name: c.signed_file_name || 'signed.pdf' }))[0];
    const bytes = x ? fileBytes(owner.clinic_id, x.id) : null;
    if (!bytes) return notFound(res);
    const ext = (x.file_name.split('.').pop() || '').toLowerCase();
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf' }[ext] ?? 'application/octet-stream';
    res.writeHead(200, { ...baseHeaders, 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename="${encodeURIComponent(x.file_name)}"` });
    res.end(req.method === 'HEAD' ? undefined : bytes);
    return true;
  }
  // A prescription or an X-ray / lab request as the clinic prints it (logo, customer ID, address…), to save as a PDF.
  if (sub.startsWith('/doc/')) {
    const id = decodeURIComponent(m[6]);
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : url.searchParams.get('lang') === 'ar' ? 'ar' : d.clinic.locale;
    const rx = m[5] === 'rx' ? d.prescriptions.find((v) => v.visit_id === id) : null;
    const rq = m[5] === 'req' ? (d.requests || []).find((r) => r.id === id) : null;
    const cs = m[5] === 'consent' ? d.consents.find((c) => c.id === id) : null;
    if (!rx && !rq && !cs) return notFound(res);
    const T = TEXT[lang];
    const title = rx ? `${T.docRx} — ${rx.pet_name}` : cs ? `${T.consentDoc} — ${cs.pet_name}` : `${rq.kind === 'LAB' ? T.labRequests : T.xrayRequests} — ${rq.pet_name}`;
    const other = lang === 'ar' ? 'en' : 'ar';
    const nonce = crypto.randomBytes(16).toString('base64');
    res.writeHead(200, {
      ...baseHeaders, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    const site = siteFor(req); // the clinic's domain, also when opened on the Railway address
    const dd = { ...d, site };
    res.end(req.method === 'HEAD' ? undefined : docPageHtml({
      nonce, lang, title,
      sheet: rx ? prescriptionSheet(dd, rx, lang) : cs ? consentSheet(dd, cs, lang) : requestSheet(dd, rq, lang),
      back: `/o/${token}#${rx ? 'prescriptions' : cs ? 'consents' : 'requests'}`,
      other: { lang: other, label: other === 'en' ? 'English' : 'عربي', href: `/o/${token}/doc/${m[5]}/${encodeURIComponent(id)}?lang=${other}` },
    }));
    return true;
  }
  if (sub === '/manifest.webmanifest') {
    const name = (d.clinic.locale === 'en' ? d.clinic.name_en : d.clinic.name_ar) || d.clinic.name_en || 'Animal Care Clinic';
    res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(JSON.stringify({
      name, short_name: name.length > 12 ? name.split(' ').slice(0, 2).join(' ') : name, start_url: `/o/${token}`, scope: `/o/${token}`, display: 'standalone',
      background_color: '#f2f5f4', theme_color: '#2e6f73', dir: d.clinic.locale === 'en' ? 'ltr' : 'rtl', lang: d.clinic.locale,
      icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
    }));
    return true;
  }
  if (sub === '/data') {
    res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(d));
    return true;
  }
  const lang = url.searchParams.get('lang') === 'en' ? 'en' : url.searchParams.get('lang') === 'ar' ? 'ar' : d.clinic.locale;
  const T = TEXT[lang];
  const clinic = (lang === 'en' ? d.clinic.name_en : d.clinic.name_ar) || d.clinic.name_en || '';
  let body;
  let filename;
  if (sub === '/calendar.ics') {
    body = calendar(fill(T.calendarName, { clinic, owner: d.owner.full_name }), feedEvents(d, T));
    filename = 'clinic-appointments.ics';
  } else {
    const a = d.appointments.find((x) => x.id === decodeURIComponent(m[3]));
    if (!a) return notFound(res);
    body = calendar(clinic, [appointmentEvent(d, a, T)]);
    filename = `appointment-${a.scheduled_at.slice(0, 10)}.ics`;
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `${sub === '/calendar.ics' ? 'inline' : 'attachment'}; filename="${filename}"` });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

// ---------------------------------------------------------------- signed consent forms (schema v26)
const OWNER_UPLOAD_MAX = 15 * 1024 * 1024; // a phone photo or a scanned PDF
const UPLOAD_TYPES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
/** What the bytes are (the name and type the phone sends are not trusted). */
function sniff(b) {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
// 10 uploads an hour per address and per owner page: enough to try again with a clearer photo.
const uploads = new Map();
function tooManyUploads(ip, token) {
  const now = Date.now();
  const keys = [`ip:${ip}`, `o:${token}`];
  const recent = keys.map((k) => (uploads.get(k) || []).filter((t) => now - t < 3600_000));
  keys.forEach((k, i) => uploads.set(k, recent[i]));
  if (recent.some((l) => l.length >= 10)) return true;
  keys.forEach((k, i) => recent[i].push(now));
  return false;
}
setInterval(() => {
  for (const [k, v] of uploads) if (!v.some((t) => Date.now() - t < 3600_000)) uploads.delete(k);
}, 600_000).unref();

/**
 * The owner sends back a consent form they signed: stored as a DOCUMENT attachment of the pet (bytes on the volume),
 * the form becomes RECEIVED (the clinic checks it: accept, or ask for a new copy), with an audit_log row and a
 * notification. Only a form of one of this owner's pets that the clinic put on this page and that still waits.
 * An owner may send it again until the clinic accepts it (the earlier file stays in the pet's Files).
 */
export async function uploadSignedConsent(pool, owner, consentId, input) {
  const bytes = Buffer.from(String(input?.file?.data ?? ''), 'base64');
  if (!bytes.length) return { status: 400, body: { error: 'file' } };
  if (bytes.length > OWNER_UPLOAD_MAX) return { status: 413, body: { error: 'file_too_large' } };
  const mime = sniff(bytes);
  if (!mime) return { status: 400, body: { error: 'file_type' } };
  const cid = owner.clinic_id;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const row = (await c.query("SELECT data, versions FROM rows WHERE clinic_id = $1 AND tbl = 'consents' AND id = $2 AND NOT deleted FOR UPDATE", [cid, String(consentId)])).rows[0];
    const pet = row && (await c.query("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'pets' AND id = $2 AND NOT deleted", [cid, String(row.data.pet_id)])).rows[0]?.data;
    const ok = row && pet && String(pet.owner_id) === String(owner.id) && Number(row.data.on_page) === 1 && ['AWAITING', 'RECEIVED'].includes(row.data.status);
    if (!ok) {
      await c.query('ROLLBACK');
      return { status: 404, body: { error: 'not found' } };
    }
    const stamp = new Date().toISOString();
    const v = `${stamp}|server`;
    const insert = async (tbl, data) => c.query("INSERT INTO rows (clinic_id, tbl, id, data, versions, deleted, seq) VALUES ($1, $2, $3, $4, $5, false, nextval('change_seq'))",
      [cid, tbl, data.id, data, Object.fromEntries(Object.keys(data).map((k) => [k, v]))]);
    const attId = crypto.randomUUID();
    const fileName = `Signed consent form ${stamp.slice(0, 10)}.${UPLOAD_TYPES[mime]}`;
    await insert('attachments', {
      id: attId, pet_id: String(pet.id), visit_id: row.data.visit_id ?? null, kind: 'DOCUMENT', file_url: `db://attachments/${attId}`, file_name: fileName,
      mime_type: mime, size_bytes: bytes.length, uploaded_by: null, created_at: stamp, updated_at: stamp,
    });
    const patch = { status: 'RECEIVED', method: 'OWNER_PAGE', signed_file_id: attId, signed_at: stamp, signer_name: owner.data.full_name ?? null, updated_at: stamp };
    await c.query("UPDATE rows SET data = data || $4::jsonb, versions = $5, seq = nextval('change_seq') WHERE clinic_id = $1 AND tbl = $2 AND id = $3",
      [cid, 'consents', String(consentId), patch, { ...row.versions, ...Object.fromEntries(Object.keys(patch).map((k) => [k, v])) }]);
    const audit = (table, recordId, action, diff) => insert('audit_log', { id: crypto.randomUUID(), user_id: null, table_name: table, record_id: recordId, action, diff: JSON.stringify(diff), at: stamp });
    await audit('attachments', attId, 'CREATE', { kind: 'DOCUMENT', file_name: fileName, size_bytes: bytes.length, via: 'owner page' });
    await audit('consents', String(consentId), 'UPDATE', { status: [row.data.status, 'RECEIVED'], signed_file_id: attId, via: 'owner page' });
    await saveFile(c, cid, attId, bytes);
    const notifications = await createConsentNotifications(c, cid, {
      consent_id: String(consentId), pet_id: String(pet.id), pet: pet.name, owner: owner.data.full_name ?? '', procedure: row.data.procedure,
    });
    await c.query('COMMIT');
    return { status: 200, body: { ok: true, attachment_id: attId }, notifications };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** A small JSON body (a booking), at most 4 KB. */
function readJson(req, max = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function notFound(res) {
  res.writeHead(404, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
  return true;
}

function live(req, res, owner) {
  const key = String(owner.clinic_id);
  const set = listeners.get(key) || new Set();
  if (set.size >= MAX_LISTENERS) {
    res.writeHead(503, { ...baseHeaders, 'Retry-After': '60' });
    res.end();
    return true;
  }
  res.writeHead(200, { ...baseHeaders, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 5000\n\n');
  set.add(res);
  listeners.set(key, set);
  req.on('close', () => set.delete(res));
  return true;
}

// ---------------------------------------------------------------- the page
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
function page(res, owner, status, token) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.writeHead(status, {
    ...baseHeaders,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  });
  // The manifest link carries the token (already checked against TOKEN), so "Add to Home Screen" opens this owner's page.
  const html = pageHtml({ nonce, text: json(TEXT), found: !!owner, credits: json(CREDITS) });
  res.end(owner ? html.replace('href="manifest.webmanifest"', `href="/o/${token}/manifest.webmanifest"`) : html.replace('<link rel="manifest" href="manifest.webmanifest">\n', ''));
  return true;
}
