import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import {
  appointmentsBetween, getAppointment, getPet, getSettings, markAppointmentReminded, overlappingAppointments, saveAppointment,
  setAppointmentStatus, type ApptRow, type PetOption,
} from '../db/repo';
import { addDays, fromLocalInput, startOfDayIso, startOfWeek, toLocalInput, today } from '../lib/dates';
import { Dialog, Field, Icon, Meta, PetPicker, StatusBadge, WaButton } from '../components/ui';
import { PageHead } from '../components/Layout';
import { useNow } from './IntakeForm';
import { VISIT_TYPES, type VisitType } from '../db/types';

const OPEN_HOUR = 9;
const CLOSE_HOUR = 22;
/** Height of one hour in the day view; .slot in styles.css uses the same value through --hour. */
const HOUR_PX = 72;
/** Shorter appointments are drawn this long, so their line of text fits. */
const MIN_DRAWN = 26;

export function Appointments() {
  const { t, fmt } = useApp();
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
    if (wantsNew) setEditing({ at: suggestedTime(date) });
  }, [wantsNew, date]);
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
        <button className="btn primary" onClick={() => setEditing({ at: suggestedTime(date) })}>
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

      {view === 'day' ? (
        <div className="with-aside">
          <DayView date={date} rows={rows} onOpen={(id) => setEditing({ id })} onNew={(at) => setEditing({ at })} />
          <aside className="hide-sm"><MiniMonth date={date} onPick={(d) => nav({ date: d })} /></aside>
        </div>
      ) : (
        <div className="week panel">
          {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => {
            const list = rows.filter((a) => toLocalInput(a.scheduled_at).slice(0, 10) === d);
            const booked = list.filter((a) => a.status === 'SCHEDULED').length;
            return (
              <div key={d} className={`day ${d === today() ? 'today' : ''} ${list.length ? '' : 'free'}`}>
                <button className="day-head" onClick={() => nav({ view: 'day', date: d })}>
                  {fmt.weekday(d)}
                  {booked > 0 && <span className="count">{booked}</span>}
                </button>
                {list.map((a) => (
                  <button key={a.id} className={`chip ${a.status}`} onClick={() => setEditing({ id: a.id })}>
                    <span className="num">{fmt.time(a.scheduled_at)}</span>
                    <b><bdi>{a.pet_name}</bdi></b>
                    <span>{t(`visitType.${a.type}`)}</span>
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

/** The next full hour within opening times, on the day being looked at. */
function suggestedTime(date: string) {
  const h = date === today() ? new Date().getHours() + 1 : OPEN_HOUR;
  return `${date}T${String(Math.min(CLOSE_HOUR - 1, Math.max(OPEN_HOUR, h))).padStart(2, '0')}:00`;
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
function DayView({ date, rows, onOpen, onNew }: { date: string; rows: ApptRow[]; onOpen: (id: string) => void; onNew: (at: string) => void }) {
  const { t, fmt } = useApp();
  const now = useNow();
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
  // Opening hours, stretched when something is booked earlier or later.
  const first = Math.min(OPEN_HOUR, ...drawn.map((x) => Math.floor(x.from / 60)));
  const last = Math.min(24, Math.max(CLOSE_HOUR, ...drawn.map((x) => Math.ceil(x.to / 60))));
  const y = (min: number) => ((min - first * 60) / 60) * HOUR_PX;
  const n = new Date(now);
  const nowMin = n.getHours() * 60 + n.getMinutes();
  const pad = (x: number) => String(x).padStart(2, '0');

  return (
    <div className="slots panel" style={{ ['--hour' as string]: `${HOUR_PX}px` }}>
      {Array.from({ length: last - first }, (_, i) => first + i).map((h) => {
        const free = !drawn.some((x) => x.from < (h + 1) * 60 && x.to > h * 60);
        const start = (half: boolean) => onNew(`${date}T${pad(h)}:${half ? '30' : '00'}`);
        return (
          <div
            key={h}
            className={`slot ${free ? 'add' : ''}`}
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
            <b><bdi>{a.pet_name}</bdi></b>
            <Meta className="muted" items={[a.owner_name, t(`visitType.${a.type}`), `${a.duration_min} ${t('common.minutes')}`, a.notes]} />
            {a.status !== 'SCHEDULED' && <span className="state">{t(`apptStatus.${a.status}`)}</span>}
          </button>
        ))}
        {date === today() && nowMin >= first * 60 && nowMin < last * 60 && <div className="now" style={{ top: y(nowMin) }} aria-hidden="true" />}
      </div>
    </div>
  );
}

function ApptDialog({ id, at, onClose }: { id?: string; at?: string; onClose: () => void }) {
  const { t, fmt, canVisit, toast, locale } = useApp();
  const navigate = useNavigate();
  const existing = useQuery(() => (id ? getAppointment(id) : undefined), [id]);
  const settings = useQuery(getSettings);
  const initialPet = useMemo<PetOption | null>(() => {
    if (!existing) return null;
    const p = getPet(existing.pet_id)!;
    return { id: p.id, name: p.name, species: p.species, owner_id: p.owner_id, owner_name: p.owner_name, owner_phone: p.owner_phone, status: p.status };
  }, [existing]);
  const [pet, setPet] = useState<PetOption | null>(initialPet);
  const [when, setWhen] = useState(existing ? toLocalInput(existing.scheduled_at) : at ?? '');
  const [duration, setDuration] = useState(existing?.duration_min ?? 20);
  const [type, setType] = useState<VisitType>(existing?.type ?? 'CHECKUP');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [overlap, setOverlap] = useState<ApptRow[] | null>(null);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  const locked = existing && existing.status !== 'SCHEDULED';

  const doSave = () => {
    saveAppointment({ pet_id: pet!.id, scheduled_at: fromLocalInput(when), duration_min: duration, type, notes }, id);
    toast(t('app.saved'));
    onClose();
  };
  const save = () => {
    if (!pet || !when) return;
    const o = overlappingAppointments(fromLocalInput(when), duration, id);
    if (o.length) setOverlap(o);
    else doSave();
  };
  const status = (s: 'DONE' | 'NO_SHOW' | 'CANCELLED' | 'SCHEDULED') => {
    if (!id) return;
    if (s === 'DONE' && canVisit) {
      onClose();
      navigate(`/pets/${existing!.pet_id}/visits/new?appointment=${id}`);
      return;
    }
    setAppointmentStatus(id, s);
    toast(t('app.saved'));
    onClose();
  };

  return (
    <Dialog
      title={id ? t('appointments.edit') : t('appointments.new')}
      onClose={onClose}
      footer={
        <>
          {existing?.status === 'SCHEDULED' && (
            <>
              <button className="btn danger" onClick={() => status('CANCELLED')}>{t('appointments.cancelAppt')}</button>
              <button className="btn" onClick={() => status('NO_SHOW')}>{t('appointments.noShow')}</button>
              <button className="btn" onClick={() => status('DONE')}><Icon name="check" /> {canVisit ? t('appointments.markDone') : t('appointments.markDoneOnly')}</button>
            </>
          )}
          {existing && existing.status !== 'SCHEDULED' && existing.status !== 'DONE' && (
            <button className="btn" onClick={() => status('SCHEDULED')}>{t('appointments.reopen')}</button>
          )}
          {existing?.visit_id && <button className="btn" onClick={() => { onClose(); navigate(`/pets/${existing.pet_id}`); }}>{t('appointments.openVisit')}</button>}
          <span className="spacer" />
          {!locked && <button className="btn primary" onClick={save} disabled={!pet || !when}>{t('common.save')}</button>}
        </>
      }
    >
      <div className="grid">
        {existing && (
          <div className="row">
            <StatusBadge ns="apptStatus" value={existing.status} />
            {existing.reminder_sent_at && <span className="sent"><Icon name="check" /> {t('common.reminded', { when: fmt.date(existing.reminder_sent_at) })}</span>}
            <span className="spacer" />
            {existing.status === 'SCHEDULED' && (
              <WaButton
                small
                phone={existing.whatsapp || existing.phone}
                text={t('wa.appointment', { owner: existing.owner_name, clinic, pet: existing.pet_name, date: fmt.date(existing.scheduled_at), time: fmt.time(existing.scheduled_at) })}
                onSent={() => markAppointmentReminded(existing.id)}
              />
            )}
          </div>
        )}
        <Field label={t('appointments.pet')} group>
          {locked ? <div className="chosen"><b><bdi>{pet?.name}</bdi></b> <bdi className="muted">{pet?.owner_name}</bdi></div> : <PetPicker value={pet} onChange={setPet} autoFocus={!id} />}
        </Field>
        <div className="grid g2">
          <Field label={t('appointments.when')}>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={!!locked} required />
          </Field>
          <Field label={t('appointments.duration')}>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} disabled={!!locked}>
              {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label={t('common.type')}>
            <select value={type} onChange={(e) => setType(e.target.value as VisitType)} disabled={!!locked}>
              {VISIT_TYPES.map((v) => <option key={v} value={v}>{t(`visitType.${v}`)}</option>)}
            </select>
          </Field>
          <Field label={t('common.notes')} optional>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!!locked} />
          </Field>
        </div>
        {overlap && (
          <div className="note warn">
            <b>{t('appointments.overlapTitle')}</b>
            <div>{t('appointments.overlapBody', { list: overlap.map((o) => `${fmt.time(o.scheduled_at)} ${o.pet_name}`).join(', ') })}</div>
            <div className="row">
              <button className="btn sm" onClick={() => setOverlap(null)}>{t('appointments.reschedule')}</button>
              <button className="btn sm primary" onClick={doSave}>{t('common.saveAnyway')}</button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
