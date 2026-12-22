import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import {
  appointmentsBetween, bookingRequests, deleteGuestAppointment, getAppointment, getPet, getSettings, guestMatch, markAppointmentReminded,
  overlappingAppointments, registerGuest, saveAppointment, setAppointmentStatus, type ApptFor, type ApptRow, type PetOption,
} from '../db/repo';
import { addDays, fromLocalInput, startOfDayIso, startOfWeek, toLocalInput, today } from '../lib/dates';
import { Badge, Confirm, Dialog, Field, Icon, Meta, PetAvatar, PetPicker, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { useNow } from './IntakeForm';
import { SPECIES, VISIT_TYPES, type VisitType } from '../db/types';
import type { T as TFunction } from '../lib/app';
import { clock, hourRows, hoursOn, parseHours, span, suggestTime, weekdayName, withinHours, type DayHours, type WeekHours } from '../lib/hours';
import { parseDateStr } from '../lib/dates';

// The day view shows the clinic's working hours (Settings → Working hours, src/lib/hours.ts); online booking on the
// clinic server offers the same hours (server/booking.mjs).
/** The clinic's working hours, re-read when the Admin changes them. */
export function useWorkingHours(): WeekHours {
  const settings = useQuery(getSettings);
  return useMemo(() => parseHours(settings.working_hours), [settings.working_hours]);
}
/** '17:00 – 22:00' in the user's language; closing 00:00 reads as midnight. */
export function useHoursLabel() {
  const { t, fmt } = useApp();
  return (d: DayHours) => `${clock(fmt.time, d.open)} – ${d.close === '00:00' ? t('hours.midnight') : clock(fmt.time, d.close)}`;
}

/** The pet's name, or for a guest who gave none, "Guest". */
export const apptPet = (a: Pick<ApptRow, 'pet_name' | 'is_guest'>, t: TFunction) => a.pet_name || (a.is_guest ? t('appointments.guest') : '');
/** The WhatsApp appointment text, for registered pets and guests alike. */
export const apptWaText = (key: string, a: ApptRow, clinic: string, t: TFunction, fmt: { date: (s: string) => string; time: (s: string) => string }) =>
  t(key, { owner: a.owner_name, clinic, pet: a.pet_name || t('appointments.yourPet'), date: fmt.date(a.scheduled_at), time: fmt.time(a.scheduled_at) });

/** Height of one hour in the day view; .slot in styles.css uses the same value through --hour. */
const HOUR_PX = 72;
/** Shorter appointments are drawn this long, so their line of text fits. */
const MIN_DRAWN = 26;

export function Appointments() {
  const { t, fmt } = useApp();
  const go = useNavigate();
  const hours = useWorkingHours();
  const [sp, setSp] = useSearchParams();
  const view = (sp.get('view') as 'day' | 'week') || 'day';
  const date = sp.get('date') || today();
  const openId = sp.get('open');
  const [editing, setEditing] = useState<{ id?: string; at?: string } | null>(openId ? { id: openId } : null);
  // A notification clicked while this screen is already open changes ?open= without remounting it.
  useEffect(() => {
    if (openId) setEditing({ id: openId });
  }, [openId]);
  // "New appointment" from the top bar or the dashboard.
  const wantsNew = sp.get('new') === '1';
  useEffect(() => {
    if (wantsNew) setEditing({ at: suggestTime(hours, date) });
  }, [wantsNew, date, hours]);
  const nav = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v == null ? n.delete(k) : n.set(k, v);
    setSp(n, { replace: true });
  };

  const from = view === 'day' ? date : startOfWeek(date);
  const days = view === 'day' ? 1 : 7;
  const rows = useQuery(() => appointmentsBetween(startOfDayIso(from), startOfDayIso(addDays(from, days))), [from, days]);
  const title = view === 'day' ? fmt.longDay(date) : `${fmt.date(from)} – ${fmt.date(addDays(from, 6))}`;
  const close = () => {
    setEditing(null);
    if (openId || wantsNew) nav({ open: null, new: null });
  };

  return (
    <div className="page">
      <PageHead title={t('appointments.title')}>
        <button className="btn" onClick={() => go('/reminders')}><Icon name="chat" /> {t('reminders.title')}</button>
        <button className="btn primary" onClick={() => setEditing({ at: suggestTime(hours, date) })}>
          <Icon name="plus" /> {t('appointments.new')}
        </button>
      </PageHead>
      <div className="cal-head">
        <div className="row nowrap">
          <button className="btn icon" onClick={() => nav({ date: addDays(date, -days) })} aria-label={t('common.prev')} title={t('common.prev')}><Icon name="prev" /></button>
          <button className="btn icon" onClick={() => nav({ date: addDays(date, days) })} aria-label={t('common.next')} title={t('common.next')}><Icon name="next" /></button>
        </div>
        <h2>{title}</h2>
        <button className="btn" onClick={() => nav({ date: today() })} disabled={date === today()}>{t('common.today')}</button>
        <input type="date" className={view === 'day' ? 'only-sm' : ''} aria-label={t('common.date')} value={date} onChange={(e) => e.target.value && nav({ date: e.target.value })} />
        <span className="spacer" />
        <div className="seg" role="group">
          <button className={view === 'day' ? 'on' : ''} aria-pressed={view === 'day'} onClick={() => nav({ view: 'day' })}>{t('appointments.day')}</button>
          <button className={view === 'week' ? 'on' : ''} aria-pressed={view === 'week'} onClick={() => nav({ view: 'week' })}>{t('appointments.week')}</button>
        </div>
      </div>

      <RequestsStrip onOpen={(id) => setEditing({ id })} />

      {view === 'day' ? (
        <div className="with-aside">
          <DayView date={date} rows={rows} hours={hours} onOpen={(id) => setEditing({ id })} onNew={(at) => setEditing({ at })} />
          <aside className="hide-sm"><MiniMonth date={date} onPick={(d) => nav({ date: d })} /></aside>
        </div>
      ) : (
        <div className="week panel">
          {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => {
            const list = rows.filter((a) => toLocalInput(a.scheduled_at).slice(0, 10) === d);
            const booked = list.filter((a) => a.status === 'SCHEDULED').length;
            const open = hoursOn(hours, d);
            return (
              <div key={d} className={`day ${d === today() ? 'today' : ''} ${list.length ? '' : 'free'} ${open ? '' : 'closed'}`}>
                <button className="day-head" onClick={() => nav({ view: 'day', date: d })}>
                  {fmt.weekday(d)}
                  {booked > 0 && <span className="count">{booked}</span>}
                </button>
                <div className="day-hours">{open ? <HoursText d={open} /> : t('hours.closed')}</div>
                {list.map((a) => (
                  <button key={a.id} className={`chip ${a.status}`} onClick={() => setEditing({ id: a.id })}>
                    <span className="num">{fmt.time(a.scheduled_at)}</span>
                    <b><bdi>{apptPet(a, t)}</bdi></b>
                    <span><Meta items={[t(`visitType.${a.type}`), !!a.is_guest && t('appointments.guest')]} /></span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {editing && <ApptDialog key={editing.id ?? editing.at} id={editing.id} at={editing.at} onClose={close} />}
    </div>
  );
}

function HoursText({ d }: { d: DayHours }) {
  return <span className="num">{useHoursLabel()(d)}</span>;
}

/** A month to jump around in; days with bookings show how many. Weeks start on Saturday. */
function MiniMonth({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const { t, fmt } = useApp();
  const [first, setFirst] = useState(`${date.slice(0, 7)}-01`);
  useEffect(() => setFirst(`${date.slice(0, 7)}-01`), [date]);
  const start = startOfWeek(first);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const counts = useQuery(() => {
    const m = new Map<string, number>();
    for (const a of appointmentsBetween(startOfDayIso(start), startOfDayIso(addDays(start, 42)))) {
      if (a.status !== 'SCHEDULED') continue;
      const d = toLocalInput(a.scheduled_at).slice(0, 10);
      m.set(d, (m.get(d) ?? 0) + 1);
    }
    return m;
  }, [start]);
  const shift = (n: number) => setFirst(`${addDays(first, n > 0 ? 32 : -1).slice(0, 7)}-01`);
  return (
    <section className="section month">
      <header>
        <h2>{fmt.month(first)}</h2>
        <div className="row nowrap">
          <button className="btn ghost sm icon" onClick={() => shift(-1)} aria-label={t('common.prev')}><Icon name="prev" /></button>
          <button className="btn ghost sm icon" onClick={() => shift(1)} aria-label={t('common.next')}><Icon name="next" /></button>
        </div>
      </header>
      <div className="month-grid">
        {cells.slice(0, 7).map((d) => <span key={d} className="dow">{fmt.dayLetter(d)}</span>)}
        {cells.map((d) => {
          const n = counts.get(d) ?? 0;
          return (
            <button key={d} className={`${d.slice(0, 7) === first.slice(0, 7) ? '' : 'out'} ${d === date ? 'on' : ''} ${d === today() ? 'today' : ''}`} aria-label={`${fmt.date(d)}${n ? ` (${n})` : ''}`} aria-current={d === date ? 'date' : undefined} onClick={() => onPick(d)}>
              {Number(d.slice(8))}
              {n > 0 && <i>{n}</i>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Appointments drawn to scale on the hours of the day; ones that overlap sit side by side. */
function DayView({ date, rows, hours, onOpen, onNew }: { date: string; rows: ApptRow[]; hours: WeekHours; onOpen: (id: string) => void; onNew: (at: string) => void }) {
  const { t, fmt, locale } = useApp();
  const now = useNow();
  const open = hoursOn(hours, date);
  const opening = open ? span(open) : null;
  const day = weekdayName(locale, parseDateStr(date).getDay());
  const drawn = useMemo(() => {
    const items = rows.map((a) => {
      const d = new Date(a.scheduled_at);
      const from = d.getHours() * 60 + d.getMinutes();
      return { a, from, to: from + Math.max(MIN_DRAWN, a.duration_min), lane: 0, lanes: 1 };
    });
    // Each run of overlapping appointments shares the width equally.
    let run: typeof items = [];
    let end = -1;
    const settle = () => run.forEach((x) => (x.lanes = Math.max(...run.map((y) => y.lane)) + 1));
    for (const x of items) {
      if (x.from >= end) {
        settle();
        run = [];
      }
      const busy = new Set(run.filter((y) => y.to > x.from).map((y) => y.lane));
      while (busy.has(x.lane)) x.lane++;
      run.push(x);
      end = Math.max(end, x.to);
    }
    settle();
    return items;
  }, [rows]);
  // The working hours of the day (src/lib/hours.ts), stretched when something is booked earlier or later.
  const base = hourRows(hours, date);
  const first = Math.min(base[0], ...drawn.map((x) => Math.floor(x.from / 60)));
  const last = Math.min(24, Math.max(base[base.length - 1] + 1, ...drawn.map((x) => Math.ceil(x.to / 60))));
  // An hour row is inside the working hours if any part of it is; an empty one books no earlier than opening time.
  const working = (h: number) => !!opening && h * 60 < opening.to && (h + 1) * 60 > opening.from;
  const y = (min: number) => ((min - first * 60) / 60) * HOUR_PX;
  const n = new Date(now);
  const nowMin = n.getHours() * 60 + n.getMinutes();
  const pad = (x: number) => String(x).padStart(2, '0');

  return (
    <div className="day-col">
    {open ? (
      <p className="muted small day-open">{t('hours.openOn', { day })} <HoursText d={open} /></p>
    ) : (
      <p className="note warn">{t('hours.closedOn', { day })}</p>
    )}
    <div className="slots panel" style={{ ['--hour' as string]: `${HOUR_PX}px` }}>
      {Array.from({ length: last - first }, (_, i) => first + i).map((h) => {
        const free = !drawn.some((x) => x.from < (h + 1) * 60 && x.to > h * 60);
        const start = (half: boolean) => {
          const at = h * 60 + (half ? 30 : 0);
          const min = working(h) ? Math.max(at, opening!.from) : at;
          onNew(`${date}T${pad(Math.floor(min / 60))}:${pad(min % 60)}`);
        };
        return (
          <div
            key={h}
            className={`slot ${free ? 'add' : ''} ${working(h) ? '' : 'off'}`}
            role="button"
            tabIndex={0}
            aria-label={`${t('appointments.new')} ${pad(h)}:00`}
            onClick={(e) => start(e.clientY - e.currentTarget.getBoundingClientRect().top > HOUR_PX / 2)}
            onKeyDown={(e) => e.key === 'Enter' && start(false)}
          >
            <span className="h">{pad(h)}:00</span>
            <span className="c">{free && <span className="hint"><Icon name="plus" /> {t('appointments.new')}</span>}</span>
          </div>
        );
      })}
      <div className="appts">
        {drawn.map(({ a, from, to, lane, lanes }) => (
          <button
            key={a.id}
            className={`appt ${a.status}`}
            style={{ top: y(from) + 1, height: ((to - from) / 60) * HOUR_PX - 2, insetInlineStart: `${(lane / lanes) * 100}%`, width: `calc(${100 / lanes}% - 4px)` }}
            onClick={() => onOpen(a.id)}
          >
            <b className="num">{fmt.time(a.scheduled_at)}</b>
            <Icon name={a.species} />
            <b><bdi>{apptPet(a, t)}</bdi></b>
            <Meta className="muted" items={[a.owner_name, !!a.is_guest && t('appointments.guest'), t(`visitType.${a.type}`), `${a.duration_min} ${t('common.minutes')}`, a.notes]} />
            {a.status !== 'SCHEDULED' && <span className="state">{t(`apptStatus.${a.status}`)}</span>}
          </button>
        ))}
        {date === today() && nowMin >= first * 60 && nowMin < last * 60 && <div className="now" style={{ top: y(nowMin) }} aria-hidden="true" />}
      </div>
    </div>
    </div>
  );
}

/** Online booking requests waiting for an answer, whatever day they are for. */
function RequestsStrip({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, fmt } = useApp();
  const list = useQuery(bookingRequests);
  if (!list.length) return null;
  return (
    <section className="section requests">
      <header>
        <h2><Icon name="globe" />{t('appointments.requests')}<span className="count">{list.length}</span></h2>
      </header>
      <p className="muted small">{t('appointments.requestsHint')}</p>
      <ul className="list">
        {list.map((a) => (
          <li key={a.id} className="link" {...rowProps(() => onOpen(a.id))}>
            <span className="time">{fmt.date(a.scheduled_at)}<br />{fmt.time(a.scheduled_at)}</span>
            <PetAvatar species={a.species} size="sm" />
            <div className="main-col">
              <b><Meta items={[apptPet(a, t), a.owner_name]} /></b>
              <div className="sub"><Meta items={[a.phone, t(`visitType.${a.type}`), a.notes]} /></div>
            </div>
            <StatusBadge ns="apptStatus" value={a.status} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type Guest = { name: string; phone: string; pet_name: string; species: string };

function ApptDialog({ id, at, onClose }: { id?: string; at?: string; onClose: () => void }) {
  const { t, fmt, canVisit, toast, locale } = useApp();
  const navigate = useNavigate();
  const existing = useQuery(() => (id ? getAppointment(id) : undefined), [id]);
  const settings = useQuery(getSettings);
  const hours = useWorkingHours();
  const hoursLabel = useHoursLabel();
  const initialPet = useMemo<PetOption | null>(() => {
    if (!existing?.pet_id) return null;
    const p = getPet(existing.pet_id);
    return p ? { id: p.id, name: p.name, species: p.species, owner_id: p.owner_id, owner_name: p.owner_name, owner_phone: p.owner_phone, status: p.status } : null;
  }, [existing?.pet_id]);
  const [mode, setMode] = useState<'pet' | 'guest'>(existing?.is_guest ? 'guest' : 'pet');
  const [pet, setPet] = useState<PetOption | null>(initialPet);
  const [guest, setGuest] = useState<Guest>({
    name: existing?.guest_name ?? '', phone: existing?.guest_phone ?? '', pet_name: existing?.guest_pet_name ?? '', species: existing?.guest_species ?? '',
  });
  const [when, setWhen] = useState(existing ? toLocalInput(existing.scheduled_at) : at ?? '');
  const [duration, setDuration] = useState(existing?.duration_min ?? 20);
  const [type, setType] = useState<VisitType>(existing?.type ?? 'CHECKUP');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  // Asked before saving: the time is taken (list), and/or it is outside the working hours (outside).
  const [overlap, setOverlap] = useState<{ list: ApptRow[]; outside: boolean; then: () => void } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [declining, setDeclining] = useState(false);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  const requested = existing?.status === 'REQUESTED';
  const open = !existing || existing.status === 'SCHEDULED' || requested;
  const locked = !open;
  const isGuest = !!existing?.is_guest;
  const match = useMemo(() => (existing?.is_guest ? guestMatch(existing.id) : null), [existing?.id, existing?.is_guest]);
  const setG = (k: keyof Guest, v: string) => setGuest((g) => ({ ...g, [k]: v }));
  const who: ApptFor | null = mode === 'pet'
    ? pet ? { pet_id: pet.id } : null
    : guest.name.trim() && guest.phone.replace(/\D/g, '').length >= 6 ? { guest: { ...guest, species: guest.species || null } } : null;
  const ready = !!who && !!when;
  // Outside the working hours: said under the time as it is picked, and asked once more on Save. An existing
  // appointment is only questioned when its time or length changes (hours may have changed since it was booked).
  const moved = !existing || when !== toLocalInput(existing.scheduled_at) || duration !== existing.duration_min;
  const whenValid = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(when);
  const outside = !locked && moved && whenValid && !withinHours(hours, when, duration);
  const dayHours = whenValid ? hoursOn(hours, when.slice(0, 10)) : null;
  const outsideText = !outside ? null : dayHours
    ? t('hours.outsideHours', { day: weekdayName(locale, parseDateStr(when).getDay()), hours: hoursLabel(dayHours) })
    : t('hours.closedOn', { day: weekdayName(locale, parseDateStr(when).getDay()) });

  /** Save the form, then run `after` (accept a request, …). Warns first if the time is already taken. */
  const save = (after?: (savedId: string) => void) => {
    if (!who || !when) return;
    const go = () => {
      const savedId = saveAppointment({ for: who, scheduled_at: fromLocalInput(when), duration_min: duration, type, notes }, id);
      after?.(savedId);
      toast(t('app.saved'));
      onClose();
    };
    const o = overlappingAppointments(fromLocalInput(when), duration, id);
    if (o.length || outside) setOverlap({ list: o, outside, then: go });
    else go();
  };
  const status = (s: 'DONE' | 'NO_SHOW' | 'CANCELLED' | 'SCHEDULED') => {
    if (!id || !existing) return;
    let petId = existing.pet_id;
    // The guest came: they become a real owner and pet first (or join the owner on file with the same phone).
    if (s === 'DONE' && isGuest) petId = arrive(false);
    if (s === 'DONE' && canVisit) {
      onClose();
      navigate(`/pets/${petId}/visits/new?appointment=${id}`);
      return;
    }
    setAppointmentStatus(id, s);
    toast(t('app.saved'));
    onClose();
  };
  /** Register the guest; returns the pet id. */
  const arrive = (close = true) => {
    const r = registerGuest(id!);
    toast(r.newOwner ? t('appointments.registeredNew') : t('appointments.registeredExisting', { owner: match?.owner?.full_name ?? '' }));
    if (close) onClose();
    return r.petId;
  };
  const remove = () => {
    deleteGuestAppointment(id!);
    toast(t('appointments.deleted'));
    onClose();
  };

  return (
    <Dialog
      title={requested ? t('appointments.request') : id ? t('appointments.edit') : t('appointments.new')}
      onClose={onClose}
      footer={
        <>
          {requested && (
            <>
              <button className="btn danger" onClick={() => setDeclining(true)}>{t('appointments.decline')}</button>
              <span className="spacer" />
              <button className="btn primary" onClick={() => save((sid) => setAppointmentStatus(sid, 'SCHEDULED'))} disabled={!ready}><Icon name="check" /> {t('appointments.accept')}</button>
            </>
          )}
          {existing?.status === 'SCHEDULED' && (
            <>
              <button className="btn danger" onClick={() => status('CANCELLED')}>{t('appointments.cancelAppt')}</button>
              <button className="btn" onClick={() => status('NO_SHOW')}>{t('appointments.noShow')}</button>
              <button className="btn" onClick={() => status('DONE')}><Icon name="check" /> {canVisit ? t('appointments.markDone') : t('appointments.markDoneOnly')}</button>
            </>
          )}
          {existing && (existing.status === 'NO_SHOW' || existing.status === 'CANCELLED') && (
            <button className="btn" onClick={() => status('SCHEDULED')}>{t('appointments.reopen')}</button>
          )}
          {isGuest && !requested && existing?.status !== 'DONE' && (
            <button className="btn danger" onClick={() => setConfirmDelete(true)}><Icon name="trash" /> {t('appointments.delete')}</button>
          )}
          {existing?.visit_id && existing.pet_id && <button className="btn" onClick={() => { onClose(); navigate(`/pets/${existing.pet_id}`); }}>{t('appointments.openVisit')}</button>}
          {!requested && <span className="spacer" />}
          {!requested && !locked && <button className="btn primary" onClick={() => save()} disabled={!ready}>{t('common.save')}</button>}
        </>
      }
    >
      <div className="grid">
        {existing && (
          <div className="row">
            <StatusBadge ns="apptStatus" value={existing.status} />
            {isGuest && <Badge kind="warn">{t('appointments.guest')}</Badge>}
            {existing.source === 'ONLINE' && <Badge>{t('appointments.online')}</Badge>}
            {existing.reminder_sent_at && <span className="sent"><Icon name="check" /> {t('common.reminded', { when: fmt.date(existing.reminder_sent_at) })}</span>}
            <span className="spacer" />
            {(existing.status === 'SCHEDULED' || requested) && (
              <WaButton
                small
                phone={existing.whatsapp || existing.phone}
                text={apptWaText(requested ? 'wa.bookingConfirmed' : 'wa.appointment', existing, clinic, t, fmt)}
                onSent={() => markAppointmentReminded(existing.id)}
              />
            )}
          </div>
        )}
        {requested && <div className="note">{t('appointments.requestNote')}</div>}
        {declining && existing && (
          <div className="note bad">
            <b>{t('appointments.declineTitle')}</b>
            <div>{t('appointments.declineBody')}</div>
            <div className="row">
              <WaButton small phone={existing.phone} text={apptWaText('wa.bookingDeclined', existing, clinic, t, fmt)} label={t('appointments.tellThem')} />
              <span className="spacer" />
              <button className="btn sm" onClick={() => setDeclining(false)}>{t('common.cancel')}</button>
              <button className="btn sm danger" onClick={remove}>{t('appointments.deleteRequest')}</button>
            </div>
          </div>
        )}
        {isGuest && existing?.status === 'SCHEDULED' && (
          <div className="note">
            <div>{match?.owner ? t('appointments.matchOwner', { owner: match.owner.full_name, pet: match.pet?.name ?? guest.pet_name ?? '' }) : t('appointments.guestArrive')}</div>
            <div className="row">
              <button className="btn sm primary" onClick={() => arrive()}>{t('appointments.register')}</button>
            </div>
          </div>
        )}
        {!locked && !requested && (!existing || isGuest) && (
          <div className="seg" role="tablist">
            <button type="button" className={mode === 'pet' ? 'on' : ''} onClick={() => setMode('pet')}>{t('appointments.forPet')}</button>
            <button type="button" className={mode === 'guest' ? 'on' : ''} onClick={() => setMode('guest')}>{t('appointments.forGuest')}</button>
          </div>
        )}
        {mode === 'pet' ? (
          <Field label={t('appointments.pet')} group>
            {locked ? <div className="chosen"><b><bdi>{pet?.name}</bdi></b> <bdi className="muted">{pet?.owner_name}</bdi></div> : <PetPicker value={pet} onChange={setPet} autoFocus={!id} />}
          </Field>
        ) : (
          <>
            {!existing && <p className="muted small">{t('appointments.guestHint')}</p>}
            <div className="grid g2">
              <Field label={t('appointments.guestName')}>
                <input type="text" value={guest.name} onChange={(e) => setG('name', e.target.value)} disabled={locked} autoFocus={!id} required autoComplete="off" />
              </Field>
              <Field label={t('appointments.guestPhone')}>
                <input type="tel" className="ltr" value={guest.phone} onChange={(e) => setG('phone', e.target.value)} disabled={locked} required inputMode="tel" />
              </Field>
              <Field label={t('appointments.guestPet')} optional>
                <input type="text" value={guest.pet_name} onChange={(e) => setG('pet_name', e.target.value)} disabled={locked} />
              </Field>
              <Field label={t('pets.species')} optional>
                <select value={guest.species} onChange={(e) => setG('species', e.target.value)} disabled={locked}>
                  <option value="">—</option>
                  {SPECIES.map((sp) => <option key={sp} value={sp}>{t(`species.${sp}`)}</option>)}
                </select>
              </Field>
            </div>
          </>
        )}
        <div className="grid g2">
          <Field label={t('appointments.when')}>
            <input type="datetime-local" value={when} onChange={(e) => { setWhen(e.target.value); setOverlap(null); }} disabled={locked} required />
            {outsideText && <small className="warn-text">{outsideText}</small>}
          </Field>
          <Field label={t('appointments.duration')}>
            <select value={duration} onChange={(e) => { setDuration(Number(e.target.value)); setOverlap(null); }} disabled={locked}>
              {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label={t('common.type')}>
            <select value={type} onChange={(e) => setType(e.target.value as VisitType)} disabled={locked}>
              {VISIT_TYPES.map((v) => <option key={v} value={v}>{t(`visitType.${v}`)}</option>)}
            </select>
          </Field>
          <Field label={t('common.notes')} optional>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={locked} />
          </Field>
        </div>
        {overlap && (
          <div className="note warn">
            {overlap.outside && <><b>{t('hours.outsideTitle')}</b><div>{outsideText}</div></>}
            {overlap.list.length > 0 && <><b>{t('appointments.overlapTitle')}</b>
            <div>{t('appointments.overlapBody', { list: overlap.list.map((o) => `${fmt.time(o.scheduled_at)} ${apptPet(o, t)}`).join(', ') })}</div></>}
            <div className="row">
              <button className="btn sm" onClick={() => setOverlap(null)}>{t('appointments.reschedule')}</button>
              <button className="btn sm primary" onClick={overlap.then}>{t('common.saveAnyway')}</button>
            </div>
          </div>
        )}
      </div>
      {confirmDelete && (
        <Confirm
          title={t('appointments.delete')}
          body={t('appointments.deleteConfirm', { name: existing?.owner_name ?? '' })}
          confirmLabel={t('appointments.delete')}
          danger
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </Dialog>
  );
}
