// Dashboard (redesigned 22 Dec 2026). The day in the order it is worked:
//  1. what you came to start (one row of buttons);
//  2. left, today: who is waiting for the vet, then today's appointments;
//  3. right, "Needs attention": one line and one button per thing to do now (lost pets, late in-patient treatments,
//     booking requests, signed forms, reminders, stock, unpaid invoices), the most urgent first, or "all clear".
// Search and "+ New" are in the top bar of every screen. Nothing is shown twice.
import { type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import {
  appointmentsBetween, bookingRequests, consentsToCheck, dueVaccinations, expiringStock, getSettings, lowDrugs, lowStock, markAppointmentReminded, newFoundCount, openBalance,
  waitingQueue, wardBoard,
} from '../db/repo';
import { addDays, daysBetween, startOfDayIso, today } from '../lib/dates';
import { Badge, Icon, Meta, PetAvatar, Section, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { QueueSection, useNow } from './IntakeForm';
import { remindersLeft } from './Reminders';
import { apptPet, apptWaText, useHoursLabel, useWorkingHours } from './Appointments';
import group from '../assets/animals/group.webp';
import { hoursOn } from '../lib/hours';

const greeting = (h = new Date().getHours()) => (h < 12 ? 'login.morning' : h < 17 ? 'login.afternoon' : 'login.evening');

function Quick({ icon, label, onClick, primary }: { icon: string; label: string; onClick: () => void; primary?: boolean }) {
  return (
    <button type="button" className={`btn quick-btn${primary ? ' primary' : ''}`} onClick={onClick}><Icon name={icon} /> {label}</button>
  );
}

/** One thing to do now: what it is in plain words, and the one button that deals with it. */
function Attn({ icon, tone, title, sub, action, onAction, className }: {
  icon: string; tone: 'bad' | 'warn' | 'info'; title: ReactNode; sub?: ReactNode; action: string; onAction: () => void; className?: string;
}) {
  return (
    <li className={`attn-row ${tone} ${className ?? ''}`}>
      <span className="attn-ic"><Icon name={icon} /></span>
      <div className="main-col">
        <b>{title}</b>
        {sub ? <div className="sub">{sub}</div> : null}
        <button type="button" className={`btn sm ${tone === 'bad' ? 'primary' : ''}`} onClick={onAction}>{action}</button>
      </div>
    </li>
  );
}

export function Dashboard() {
  const { t, fmt, canVisit, canIntake, locale, user } = useApp();
  const nav = useNavigate();
  const d = today();
  const appts = useQuery(() => appointmentsBetween(startOfDayIso(d), startOfDayIso(addDays(d, 1))), [d]);
  const due = useQuery(() => dueVaccinations(7));
  const waiting = useQuery(waitingQueue);
  const ward = useQuery(wardBoard);
  const foundNew = useQuery(newFoundCount);
  const money = useQuery(openBalance);
  const toRemind = useQuery(remindersLeft);
  const lowItems = useQuery(lowStock);
  const lowDrugList = useQuery(lowDrugs);
  const expiring = useQuery(() => expiringStock(30));
  const requests = useQuery(bookingRequests);
  const consentsBack = useQuery(consentsToCheck);
  const settings = useQuery(getSettings);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  const hoursToday = hoursOn(useWorkingHours(), d);
  const hoursLabel = useHoursLabel();
  const now = useNow();
  const next = appts.find((a) => a.status === 'SCHEDULED' && new Date(a.scheduled_at).getTime() >= now - 15 * 60_000);
  const late = ward.reduce((s, r) => s + r.tasks.filter((x) => x.status === 'DUE' && new Date(x.due_at).getTime() < now - 10 * 60_000).length, 0);
  const firstName = (user?.name ?? '').replace(/^(dr\.?|د\.?)\s+/i, '').split(/\s+/)[0];
  const overdueVacc = due.filter((v) => daysBetween(d, v.next_due_at) < 0).length;
  const waitingNow = waiting.filter((w) => w.stage === 'WAITING').length;
  const stockParts = [
    ...lowItems.map((r) => `${locale === 'ar' ? r.name_ar : r.name_en}: ${fmt.num(r.on_hand, 2)}`),
    ...lowDrugList.map((x) => `${x.name}: ${fmt.num(x.stock_qty ?? 0, 2)}${x.stock_unit ? ` ${x.stock_unit}` : ''}`),
  ];

  const rows: ReactNode[] = [];
  if (foundNew > 0) {
    rows.push(<Attn key="found" className="found-banner" icon="siren" tone="bad" title={t('lostFound.dashboard', { n: foundNew })} action={t('dashboard.foundBtn')} onAction={() => nav('/lost-found')} />);
  }
  if (late > 0) {
    rows.push(<Attn key="ward" className="attn-ward" icon="clock" tone="bad" title={t('dashboard.wardLate', { n: late })} sub={t('dashboard.wardSub', { n: ward.length })} action={t('dashboard.openWard')} onAction={() => nav('/ward')} />);
  }
  if (requests.length > 0) {
    // Online booking requests from /book (people with no record yet): staff accept or decline them in Appointments.
    rows.push(<Attn key="requests" className="attn-requests" icon="globe" tone="warn" title={t('dashboard.requests', { n: requests.length })} action={t('dashboard.requestsOpen')} onAction={() => nav('/appointments?view=week')} />);
  }
  if (consentsBack.length > 0) {
    // Signed consent forms owners sent back from their page (schema v26): someone checks each one.
    rows.push(<Attn key="consents" className="attn-consents" icon="sign" tone="warn" title={`${t('consent.toCheck')}: ${consentsBack.length}`}
      sub={consentsBack.slice(0, 3).map((c) => <div key={c.id}><Meta items={[c.pet_name, c.owner_name, c.procedure]} /></div>)}
      action={t('common.open')} onAction={() => nav(`/consents/${consentsBack[0].id}`)} />);
  }
  if (due.length > 0 || toRemind > 0) {
    rows.push(
      <Attn key="remind" className="attn-reminders" icon="syringe" tone={overdueVacc ? 'warn' : 'info'}
        title={due.length ? t('dashboard.vaccRow', { n: due.length }) : t('dashboard.remindRow', { n: toRemind })}
        sub={overdueVacc || toRemind ? <Meta items={[!!overdueVacc && t('dashboard.overdueN', { n: overdueVacc }), !!toRemind && t('dashboard.notSent', { n: toRemind })]} /> : undefined}
        action={t('dashboard.sendReminders')} onAction={() => nav('/reminders')} />,
    );
  }
  if (stockParts.length || expiring.length) {
    rows.push(
      <Attn key="stock" className="low-stock" icon="box" tone="warn"
        title={stockParts.length ? t('dashboard.stockLow', { n: stockParts.length }) : t('dashboard.stockExpiring', { n: expiring.length })}
        sub={<>
          {stockParts.length > 0 && <div><Meta items={stockParts} /></div>}
          {expiring.length > 0 && <div>{t('stock.expiringSoon')} <Meta items={[...expiring.slice(0, 3).map((b) => `${locale === 'ar' ? b.name_ar : b.name_en}${b.batch_no ? ` (${b.batch_no})` : ''}: ${fmt.date(b.expires_at!)}`), expiring.length > 3 && `+${expiring.length - 3}`]} /></div>}
        </>}
        action={t('dashboard.stockBtn')} onAction={() => nav(lowDrugList.length && !lowItems.length && !expiring.length ? '/stock/drugs' : '/stock')} />,
    );
  }
  if (money.n > 0) {
    rows.push(<Attn key="money" className="attn-invoices" icon="receipt" tone="info" title={t('dashboard.unpaidRow', { n: money.n })} sub={t('dashboard.stillDue', { amount: fmt.money(money.due) })} action={t('dashboard.invoicesBtn')} onAction={() => nav('/invoices')} />);
  }

  return (
    <div className="page dash">
      <div className="dash-hello">
        <PageHead
          title={`${t(greeting())}${firstName ? `${locale === 'ar' ? '، ' : ', '}${firstName}` : ''}`}
          sub={<Meta items={[fmt.longDay(d), hoursToday ? t('hours.openToday', { hours: hoursLabel(hoursToday) }) : t('hours.closedToday')]} />}
        />
        <img className="dash-animals" src={group} alt="" width={1613} height={760} />
      </div>

      <nav className="quick" aria-label={t('dashboard.quick')}>
        {canVisit && <Quick primary icon="stethoscope" label={t('nav.newVisit')} onClick={() => nav('/visits/new')} />}
        {canIntake && <Quick primary={!canVisit} icon="clipboard" label={t('nav.intake')} onClick={() => nav('/intake/new')} />}
        <Quick icon="calendar" label={t('dashboard.book')} onClick={() => nav(`/appointments?view=day&date=${d}&new=1`)} />
        <Quick icon="userPlus" label={t('dashboard.newOwner')} onClick={() => nav('/owners/new')} />
        <Quick icon="print" label={t('blankReport.button')} onClick={() => nav('/reports/blank')} />
      </nav>

      <div className="cols">
        <div className="stack">
          {(waitingNow > 0 || waiting.length > 0) && <QueueSection />}
          <Section
            title={t('dashboard.todayAppts')}
            icon="calendar"
            count={appts.length}
            className="appts schedule"
            actions={<a className="btn ghost sm" href="#/appointments">{t('dashboard.openCalendar')}</a>}
          >
            <ul className="list">
              {appts.length === 0 && <li className="empty">{t('dashboard.noAppts')}</li>}
              {appts.map((a) => (
                <li
                  key={a.id}
                  className={`link ${a.status === 'SCHEDULED' || a.status === 'REQUESTED' ? '' : 'past'} ${a.id === next?.id ? 'next' : ''}`}
                  {...rowProps(() => nav(`/appointments?view=day&date=${d}&open=${a.id}`))}
                >
                  <span className="time">{fmt.time(a.scheduled_at)}</span>
                  <PetAvatar species={a.species} size="sm" />
                  <div className="main-col">
                    <b><bdi>{apptPet(a, t)}</bdi></b>
                    <div className="sub"><Meta items={[a.owner_name, !!a.is_guest && t('appointments.guest'), t(`visitType.${a.type}`), a.notes]} /></div>
                  </div>
                  <div className="end-col">
                    {a.id === next?.id ? <Badge kind="info">{t('dashboard.nextBadge')}</Badge> : a.status !== 'SCHEDULED' && <StatusBadge ns="apptStatus" value={a.status} />}
                    {a.status === 'SCHEDULED' && (
                      <WaButton small phone={a.whatsapp || a.phone} label="" text={apptWaText('wa.appointment', a, clinic, t, fmt)} onSent={() => markAppointmentReminded(a.id)} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Section>
          {waiting.length === 0 && canIntake && <QueueSection />}
        </div>

        <Section title={t('dashboard.attention')} icon="bell" count={rows.length || undefined} className="attention">
          <ul className="list attn">
            {rows.length ? rows : <li className="empty all-clear"><Icon name="check" /> {t('dashboard.allClear')}</li>}
          </ul>
        </Section>
      </div>
    </div>
  );
}
