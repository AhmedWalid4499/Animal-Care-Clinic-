// Notifications (docs/CLOUD-PLAN.md, Phase 3). Accepted changes become notifications for the other users of the
// clinic: stored per user (the bell), pinged over the WebSocket (open apps, desktop apps in the tray), and sent
// as Web Push to browsers/phones even when the app is closed.
import crypto from 'node:crypto';
import webpush from 'web-push';

export const KINDS = ['appointment', 'visit', 'payment', 'conflict', 'queue', 'found', 'lab', 'consent', 'ownercall'];

// ---------------------------------------------------------------- what happened → notifications
/**
 * @param {import('pg').PoolClient} c
 * @param {string} clinicId
 * @param {{id:string,name:string}} actor
 * @param {{tbl:string,id:string,isNew:boolean,before:object|null,after:object,cols:object}[]} events accepted changes
 * @param {{tbl:string,id:string,col:string,otherUser:string,actorWon:boolean,after:object}[]} conflicts
 */
export async function createNotifications(c, clinicId, actor, events, conflicts, { seenSeq = null, firstSeq = 0 } = {}) {
  const users = (await c.query(
    "SELECT id, data->>'locale' AS locale, data->>'role' AS role, COALESCE(data->>'notify_off', '') AS off FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND (data->>'is_active')::int = 1 AND COALESCE(data->>'role', '') <> 'LAB'",
    [clinicId],
  )).rows;
  const byId = new Map(users.map((u) => [u.id, u]));
  const wants = (u, kind) => !u.off.split(',').map((s) => s.trim()).includes(kind);
  const petCache = new Map();
  async function pet(petId) {
    if (!petId) return {};
    if (!petCache.has(petId)) {
      const r = (await c.query(
        "SELECT p.data->>'name' AS pet, o.data->>'full_name' AS owner FROM rows p LEFT JOIN rows o ON o.clinic_id = p.clinic_id AND o.tbl = 'owners' AND o.id = p.data->>'owner_id' WHERE p.clinic_id = $1 AND p.tbl = 'pets' AND p.id = $2",
        [clinicId, petId],
      )).rows[0];
      petCache.set(petId, r ?? {});
    }
    return petCache.get(petId);
  }

  const out = [];
  const add = (userId, kind, event, data) => {
    const u = byId.get(userId);
    if (!u || !wants(u, kind)) return;
    out.push({ id: crypto.randomUUID(), user_id: userId, locale: u.locale || 'ar', kind, event, data: { ...data, by: actor.name } });
  };
  const everyoneElse = (kind, event, data) => users.forEach((u) => u.id !== actor.id && add(u.id, kind, event, data));

  for (const e of events) {
    const a = e.after;
    if (e.tbl === 'appointments') {
      // A guest (schema v25) has no pet/owner record yet: name them from the booking itself.
      const who = a.pet_id ? await pet(a.pet_id) : { pet: a.guest_pet_name || a.guest_name || '', owner: a.guest_name || '', phone: a.guest_phone || '' };
      const base = { appointment_id: e.id, pet_id: a.pet_id, at: a.scheduled_at, type: a.type, ...who };
      const placed = e.isNew || ('scheduled_at' in e.cols && e.before?.scheduled_at !== a.scheduled_at);
      if (e.isNew) everyoneElse('appointment', 'booked', base);
      else if ('status' in e.cols && e.before?.status === 'REQUESTED' && a.status === 'SCHEDULED') everyoneElse('appointment', 'accepted', base);
      else if ('scheduled_at' in e.cols && e.before?.scheduled_at !== a.scheduled_at) everyoneElse('appointment', 'moved', { ...base, from: e.before?.scheduled_at });
      else if ('status' in e.cols && e.before?.status !== a.status) everyoneElse('appointment', String(a.status).toLowerCase(), base);
      // Double booking that no device could warn about (booked on two devices without a connection): the other
      // booking reached the server after this device last synced. Tell both people.
      if (placed && a.status === 'SCHEDULED' && seenSeq !== null && a.scheduled_at) {
        for (const o of await unseenOverlaps(c, clinicId, e.id, a, seenSeq, firstSeq)) {
          const other = o.data.pet_id ? { ...(await pet(o.data.pet_id)) } : { pet: o.data.guest_pet_name || o.data.guest_name || '' };
          add(actor.id, 'appointment', 'overlap', { ...base, other_pet: other.pet, other_at: o.data.scheduled_at, other_id: o.id });
          const booker = stampUser(o.versions?.scheduled_at);
          if (booker && booker !== actor.id) add(booker, 'appointment', 'overlap', { appointment_id: o.id, pet_id: o.data.pet_id, at: o.data.scheduled_at, ...other, other_pet: base.pet, other_at: a.scheduled_at, other_id: e.id });
        }
      }
    } else if (e.tbl === 'visits') {
      // Pre-diagnosis (Phase 5): a patient joins the vet's queue → tell the vets (Admins and Doctors).
      const stage = a.stage ?? 'DONE'; // devices older than schema v4 send no stage
      const stageChanged = e.isNew || ('stage' in e.cols && (e.before?.stage ?? 'DONE') !== stage);
      if (stage === 'WAITING' && stageChanged) {
        const data = { visit_id: e.id, pet_id: a.pet_id, urgency: a.urgency, complaint: a.complaint ?? '', ...(await pet(a.pet_id)) };
        users.forEach((u) => u.id !== actor.id && (u.role === 'ADMIN' || u.role === 'DOCTOR') && add(u.id, 'queue', a.urgency === 'EMERGENCY' ? 'emergency' : 'waiting', data));
      } else if (stage === 'DONE' && stageChanged && (await hasAppointmentToday(c, clinicId, a.pet_id))) {
        // A finished visit, only for a pet booked today (the front desk is waiting for it); others would be noise.
        everyoneElse('visit', 'recorded', { visit_id: e.id, pet_id: a.pet_id, type: a.type, ...(await pet(a.pet_id)) });
      }
    } else if (e.tbl === 'payments' && e.isNew) {
      const inv = (await c.query("SELECT data FROM rows WHERE clinic_id = $1 AND tbl = 'invoices' AND id = $2", [clinicId, a.invoice_id])).rows[0]?.data;
      const owner = inv ? (await c.query("SELECT data->>'full_name' AS n FROM rows WHERE clinic_id = $1 AND tbl = 'owners' AND id = $2", [clinicId, inv.owner_id])).rows[0]?.n : null;
      everyoneElse('payment', 'recorded', { invoice_id: a.invoice_id, amount: a.amount, method: a.method, number: inv?.number, owner });
    }
  }
  for (const k of conflicts) {
    const label = k.tbl === 'owners' ? k.after.full_name : k.tbl === 'pets' ? k.after.name : (await pet(k.after.pet_id)).pet;
    const data = { tbl: k.tbl, id: k.id, col: k.col, label, pet_id: k.tbl === 'pets' ? k.id : k.after.pet_id, owner_id: k.tbl === 'owners' ? k.id : undefined };
    if (k.actorWon) add(k.otherUser, 'conflict', 'replaced', data); // your earlier edit was replaced by the actor's
    else out.push({ id: crypto.randomUUID(), user_id: actor.id, locale: byId.get(actor.id)?.locale || 'ar', kind: 'conflict', event: 'kept', data: { ...data, by: (await nameOf(c, clinicId, k.otherUser)) } });
  }
  for (const n of out) {
    await c.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, clinicId, n.user_id, n.kind, n.event, n.data]);
  }
  return out;
}

/**
 * Lost & found (schema v18): someone scanned a pet's collar tag and pressed Alert. Everyone at the clinic is told
 * (each person can switch the kind off in the bell). Returns the stored notifications, to deliver like the others.
 */
export async function createFoundNotifications(c, clinicId, data) {
  const users = (await c.query(
    "SELECT id, data->>'locale' AS locale, COALESCE(data->>'notify_off', '') AS off FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND (data->>'is_active')::int = 1 AND COALESCE(data->>'role', '') <> 'LAB'",
    [clinicId],
  )).rows;
  const out = users
    .filter((u) => !u.off.split(',').map((s) => s.trim()).includes('found'))
    .map((u) => ({ id: crypto.randomUUID(), user_id: u.id, locale: u.locale || 'ar', kind: 'found', event: data.located ? 'located' : 'reported', data }));
  for (const n of out) {
    await c.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, clinicId, n.user_id, n.kind, n.event, n.data]);
  }
  return out;
}

/** A lab doctor uploaded results on the lab extranet (server/lab.mjs): the Admins and Doctors who want lab notifications. */
export async function createLabNotifications(c, clinicId, data) {
  const users = (await c.query(
    "SELECT id, data->>'locale' AS locale, COALESCE(data->>'notify_off', '') AS off FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND (data->>'is_active')::int = 1 AND data->>'role' IN ('ADMIN', 'DOCTOR')",
    [clinicId],
  )).rows;
  const out = users
    .filter((u) => !u.off.split(',').map((s) => s.trim()).includes('lab'))
    .map((u) => ({ id: crypto.randomUUID(), user_id: u.id, locale: u.locale || 'ar', kind: 'lab', event: 'results', data }));
  for (const n of out) {
    await c.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, clinicId, n.user_id, n.kind, n.event, n.data]);
  }
  return out;
}

/**
 * An owner uploaded the signed copy of a consent form on their page (schema v26, server/portal.mjs): everyone at the
 * clinic who wants consent notifications, to check it.
 */
export async function createConsentNotifications(c, clinicId, data) {
  const users = (await c.query(
    "SELECT id, data->>'locale' AS locale, COALESCE(data->>'notify_off', '') AS off FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND (data->>'is_active')::int = 1 AND COALESCE(data->>'role', '') <> 'LAB'",
    [clinicId],
  )).rows;
  const out = users
    .filter((u) => !u.off.split(',').map((s) => s.trim()).includes('consent'))
    .map((u) => ({ id: crypto.randomUUID(), user_id: u.id, locale: u.locale || 'ar', kind: 'consent', event: 'returned', data }));
  for (const n of out) {
    await c.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, clinicId, n.user_id, n.kind, n.event, n.data]);
  }
  return out;
}

/**
 * An owner booked on their page (event 'online'), or someone with no record sent a request from the public booking
 * page (event 'requested', server/booking.mjs): everyone at the clinic who wants appointment notifications.
 */
export async function createOnlineBookingNotifications(c, clinicId, data, event = 'online') {
  const users = (await c.query(
    "SELECT id, data->>'locale' AS locale, COALESCE(data->>'notify_off', '') AS off FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND NOT deleted AND (data->>'is_active')::int = 1 AND COALESCE(data->>'role', '') <> 'LAB'",
    [clinicId],
  )).rows;
  const out = users
    .filter((u) => !u.off.split(',').map((s) => s.trim()).includes('appointment'))
    .map((u) => ({ id: crypto.randomUUID(), user_id: u.id, locale: u.locale || 'ar', kind: 'appointment', event, data }));
  for (const n of out) {
    await c.query('INSERT INTO notifications (id, clinic_id, user_id, kind, event, data) VALUES ($1,$2,$3,$4,$5,$6)', [n.id, clinicId, n.user_id, n.kind, n.event, n.data]);
  }
  return out;
}

const stampUser = (s) => (s ? s.split('|')[2] || null : null);
/** Scheduled appointments overlapping `a` that arrived after `seenSeq` (not from this same push). */
async function unseenOverlaps(c, clinicId, id, a, seenSeq, firstSeq) {
  const start = new Date(a.scheduled_at);
  if (Number.isNaN(start.getTime())) return [];
  const end = new Date(start.getTime() + Number(a.duration_min || 20) * 60_000);
  return (await c.query(
    `SELECT id, data, versions FROM rows WHERE clinic_id = $1 AND tbl = 'appointments' AND NOT deleted AND id <> $2
       AND data->>'status' = 'SCHEDULED' AND seq > $3 AND ($6 = 0 OR seq < $6)
       AND (data->>'scheduled_at')::timestamptz < $5
       AND (data->>'scheduled_at')::timestamptz + make_interval(mins => COALESCE(NULLIF(data->>'duration_min', '')::int, 20)) > $4`,
    [clinicId, id, seenSeq, start.toISOString(), end.toISOString(), firstSeq],
  )).rows;
}

async function hasAppointmentToday(c, clinicId, petId) {
  const r = await c.query(
    `SELECT 1 FROM rows WHERE clinic_id = $1 AND tbl = 'appointments' AND NOT deleted AND data->>'pet_id' = $2
       AND data->>'status' <> 'CANCELLED'
       AND ((data->>'scheduled_at')::timestamptz AT TIME ZONE 'Africa/Cairo')::date = (now() AT TIME ZONE 'Africa/Cairo')::date LIMIT 1`,
    [clinicId, petId],
  );
  return r.rowCount > 0;
}

async function nameOf(c, clinicId, userId) {
  return (await c.query("SELECT data->>'name' AS n FROM rows WHERE clinic_id = $1 AND tbl = 'users' AND id = $2", [clinicId, userId])).rows[0]?.n ?? '';
}

// ---------------------------------------------------------------- push text (the app renders its own from i18n)
const T = {
  en: {
    title: { appointment: 'Appointment', visit: 'Visit', payment: 'Payment', conflict: 'Edit replaced', queue: 'Waiting for the vet', found: '🐾 Lost & found', lab: '🧪 Lab results', consent: '✍ Consent form', ownercall: '📞 Missed customer call' },
    lab: { results: '{lab} sent {n} result(s) for {pet} ({owner})' },
    consent: { returned: '{owner} sent back the signed consent form for {pet} ({procedure}). Check it.' },
    ownercall: { missed: '{owner} ({pets}) called the clinic from their page; nobody answered. Call back: {phone}' },
    found: { reported: '{pet} ({owner}) was found: someone scanned the collar tag', located: '{pet} ({owner}) was found: someone scanned the collar tag and shared the location' },
    queue: { waiting: '{by} sent {pet} ({owner}) to the vet: {complaint}', emergency: '🚨 Emergency: {pet} ({owner}) is waiting for the vet: {complaint}' },
    appointment: {
      booked: '{by} booked {pet} ({owner}) for {at}',
      online: '🌐 {owner} booked {pet} online for {at}',
      requested: '🌐 New booking request: {pet} ({owner}, {phone}) for {at}. Accept or decline it.',
      accepted: '{by} accepted the online booking request for {pet} ({at})',
      moved: '{by} moved {pet}’s appointment to {at}',
      cancelled: '{by} cancelled {pet}’s appointment ({at})',
      no_show: '{pet} was marked no-show ({at})',
      done: '{by} marked {pet}’s appointment done',
      scheduled: '{by} reopened {pet}’s appointment ({at})',
      overlap: 'Double booking: {pet} ({at}) overlaps {other_pet} ({other_at}); they were booked on two devices without a connection',
    },
    visit: { recorded: '{by} recorded a visit for {pet} ({owner})' },
    payment: { recorded: '{by} recorded a payment of {amount} for {owner} ({number})' },
    conflict: { replaced: '{by} changed {label} after you; your edit was replaced', kept: 'Your change to {label} was not applied: {by} changed it later' },
  },
  ar: {
    title: { appointment: 'موعد', visit: 'زيارة', payment: 'دفعة', conflict: 'تعديل استُبدل', queue: 'في انتظار الطبيب', found: '🐾 المفقودات', lab: '🧪 نتائج التحاليل', consent: '✍ إقرار الموافقة', ownercall: '📞 مكالمة عميل فائتة' },
    lab: { results: '{lab} أرسل {n} نتيجة لـ {pet} ({owner})' },
    consent: { returned: '{owner} أرسل إقرار الموافقة الموقّع لـ {pet} ({procedure}). راجعه.' },
    ownercall: { missed: '{owner} ({pets}) اتصل بالعيادة من صفحته ولم يرد أحد. اتصل به: {phone}' },
    found: { reported: 'تم العثور على {pet} ({owner}): شخص مسح بطاقة الطوق', located: 'تم العثور على {pet} ({owner}): شخص مسح بطاقة الطوق وشارك الموقع' },
    queue: { waiting: '{by} أرسل {pet} ({owner}) إلى الطبيب: {complaint}', emergency: '🚨 حالة طارئة: {pet} ({owner}) في انتظار الطبيب: {complaint}' },
    appointment: {
      booked: '{by} حجز موعداً لـ {pet} ({owner}) يوم {at}',
      online: '🌐 {owner} حجز موعداً لـ {pet} عبر الإنترنت يوم {at}',
      requested: '🌐 طلب حجز جديد: {pet} ({owner}، {phone}) يوم {at}. اقبله أو ارفضه.',
      accepted: '{by} قبل طلب الحجز لـ {pet} ({at})',
      moved: '{by} غيّر موعد {pet} إلى {at}',
      cancelled: '{by} ألغى موعد {pet} ({at})',
      no_show: '{pet} لم يحضر موعده ({at})',
      done: '{by} أنهى موعد {pet}',
      scheduled: '{by} أعاد فتح موعد {pet} ({at})',
      overlap: 'حجز مزدوج: {pet} ({at}) يتداخل مع {other_pet} ({other_at})؛ حُجزا على جهازين دون اتصال',
    },
    visit: { recorded: '{by} سجّل زيارة لـ {pet} ({owner})' },
    payment: { recorded: '{by} سجّل دفعة {amount} من {owner} ({number})' },
    conflict: { replaced: '{by} عدّل {label} بعدك، فاستُبدل تعديلك', kept: 'لم يُحفظ تعديلك على {label}: {by} عدّله لاحقاً' },
  },
};
const TZ = 'Africa/Cairo';
function fmtWhen(iso, locale) {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
function cairoDate(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}
export function urlFor(n) {
  const d = n.data;
  if (n.kind === 'appointment') return `/#/appointments?view=day&date=${d.at ? cairoDate(d.at) : ''}&open=${d.appointment_id}`;
  if (n.kind === 'visit') return `/#/pets/${d.pet_id}`;
  if (n.kind === 'payment') return `/#/invoices/${d.invoice_id}`;
  if (n.kind === 'queue') return '/#/';
  if (n.kind === 'found') return `/#/lost-found?open=${d.report_id}`;
  if (n.kind === 'lab') return `/#/pets/${d.pet_id}?tab=labs`;
  if (n.kind === 'consent') return `/#/consents/${d.consent_id}`;
  if (n.kind === 'ownercall') return `/#/owners/${d.owner_id}`;
  if (n.kind === 'conflict') return d.tbl === 'appointments' ? `/#/appointments?open=${d.id}` : d.owner_id ? `/#/owners/${d.owner_id}` : d.pet_id ? `/#/pets/${d.pet_id}` : '/#/';
  return '/#/';
}
export function pushText(n) {
  const L = T[n.locale === 'en' ? 'en' : 'ar'];
  const tpl = L[n.kind]?.[n.event] ?? '';
  const amount = n.data.amount != null ? new Intl.NumberFormat(n.locale === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn', { style: 'currency', currency: 'EGP' }).format(Number(n.data.amount) / 100) : '';
  const vars = { ...n.data, at: fmtWhen(n.data.at, n.locale), other_at: fmtWhen(n.data.other_at, n.locale), amount, label: n.data.label ?? '' };
  const body = tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '') + '').replace(/\(\s*\)/g, '').replace(/[:：]\s*$/, '').trim();
  return { title: L.title[n.kind] ?? 'Animal Care Clinic', body, url: urlFor(n), tag: n.id, id: n.id };
}

// ---------------------------------------------------------------- Web Push
export async function setupPush(pool) {
  let pub = (await pool.query("SELECT value FROM server_meta WHERE key = 'vapid_public'")).rows[0]?.value;
  let priv = (await pool.query("SELECT value FROM server_meta WHERE key = 'vapid_private'")).rows[0]?.value;
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey;
    priv = k.privateKey;
    await pool.query("INSERT INTO server_meta (key, value) VALUES ('vapid_public', $1), ('vapid_private', $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [pub, priv]);
  }
  webpush.setVapidDetails(`mailto:${process.env.ADMIN_EMAIL || 'admin@animal-care-clinic.local'}`, pub, priv);
  return pub;
}

/** Send each notification to its user's browsers/phones. Dead subscriptions are removed. */
export async function sendPush(pool, notifications) {
  for (const n of notifications) await pushTo(pool, n.user_id, pushText(n));
}

/** One push message ({title, body, url, tag, id}) to every browser/phone of one person. */
export async function pushTo(pool, userId, payload, ttl = 24 * 3600) {
  const subs = (await pool.query('SELECT endpoint, keys FROM push_subscriptions WHERE user_id = $1', [userId])).rows;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: ttl });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [s.endpoint]);
      else console.warn('push failed', e.statusCode ?? e.message);
    }
  }
}

// ---------------------------------------------------------------- chat push text (Phase 7)
const CHAT_T = {
  en: { mentioned: '{by} mentioned you', voice: '🎤 Voice message', photo: '📷 Photo', file: '📎 {name}', group: 'Group chat', clinic: 'Whole clinic', calling: '📞 {by} is calling you', missed: 'Missed call from {by}', callTitle: 'Call' },
  ar: { mentioned: '{by} أشار إليك', voice: '🎤 رسالة صوتية', photo: '📷 صورة', file: '📎 {name}', group: 'محادثة جماعية', clinic: 'العيادة كلها', calling: '📞 {by} يتصل بك', missed: 'مكالمة فائتة من {by}', callTitle: 'مكالمة' },
};
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

/** A chat message as a phone notification, in the reader's language. */
export function chatPushText({ locale, sender, conversation, message, mentioned = false }) {
  const L = CHAT_T[locale === 'en' ? 'en' : 'ar'];
  const where = conversation.kind === 'direct' ? null : conversation.kind === 'clinic' ? L.clinic : conversation.title || L.group;
  const isImage = message.file && /^image\//.test(message.file.mime ?? '');
  const isVoice = message.file && /^audio\//.test(message.file.mime ?? '');
  const body = message.body ? String(message.body).slice(0, 180) : message.file ? (isImage ? L.photo : isVoice ? L.voice : fill(L.file, { name: message.file.name })) : '';
  const who = mentioned ? fill(L.mentioned, { by: sender }) : sender;
  return { title: where ? `${who} · ${where}` : who, body, url: `/#/chat/${conversation.id}`, tag: `chat-${conversation.id}`, renotify: true, id: message.id };
}
/** An owner is calling the clinic from their page (to the staff chosen to answer). */
export function ownerCallPushText({ locale, owner, callId, ownerId }) {
  const en = locale === 'en';
  return { title: en ? '📞 Customer call' : '📞 مكالمة عميل', body: en ? `${owner} is calling the clinic` : `${owner} يتصل بالعيادة`, url: `/#/owners/${ownerId}`, tag: `call-${callId}`, renotify: true, id: callId };
}
export function callPushText({ locale, caller, callId, conversationId, missed }) {
  const L = CHAT_T[locale === 'en' ? 'en' : 'ar'];
  return { title: L.callTitle, body: fill(missed ? L.missed : L.calling, { by: caller }), url: conversationId ? `/#/chat/${conversationId}` : '/#/chat', tag: `call-${callId}`, renotify: true, id: callId };
}
