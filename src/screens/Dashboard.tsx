import { useNavigate } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { appointmentsBetween, dueVaccinations, getSettings, markAppointmentReminded, markVaccinationReminded, openInvoicesTotal, waitingQueue, type DueRow } from '../db/repo';
import { addDays, daysBetween, startOfDayIso, today } from '../lib/dates';
import { Badge, Icon, Meta, PetAvatar, Section, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { QueueSection, useNow } from './IntakeForm';

/** The day, in the order it is worked: who is waiting now, who comes next, then who to remind. */
export function Dashboard() {
  const { t, fmt, canVisit, locale } = useApp();
  const nav = useNavigate();
  const now = useNow();
  const d = today();
  const appts = useQuery(() => appointmentsBetween(startOfDayIso(d), startOfDayIso(addDays(d, 1))), [d]);
  const due = useQuery(() => dueVaccinations(7));
  const waiting = useQuery(waitingQueue);
  const open = useQuery(openInvoicesTotal);
  const settings = useQuery(getSettings);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  const next = appts.find((a) => a.status === 'SCHEDULED' && new Date(a.scheduled_at).getTime() >= now - 10 * 60_000);
  const unsent = due.filter((v) => !v.reminder_sent_at).length;
  const overdue = due.filter((v) => v.next_due_at < d);
  const soon = due.filter((v) => v.next_due_at >= d);

  const dueRow = (v: DueRow) => {
    const n = daysBetween(d, v.next_due_at);
    return (
      <li key={v.vaccination_id} className="link" {...rowProps(() => nav(`/pets/${v.pet_id}?tab=vaccinations`))}>
        <PetAvatar species={v.species} size="sm" />
        <div className="main-col">
          <b><bdi>{v.pet_name}</bdi></b>
          <div className="sub"><Meta items={[v.vaccine, v.owner_name]} /></div>
          <div className={n < 0 ? 'sub bad-text' : 'sub'}>
            {n < 0 ? t('dashboard.overdue', { n: -n }) : n === 0 ? t('dashboard.dueToday') : t('dashboard.dueIn', { n })}
          </div>
        </div>
        <div className="end-col">
          <WaButton
            small
            phone={v.whatsapp || v.phone}
            label={t('dashboard.remind')}
            text={t('wa.vaccination', { owner: v.owner_name, clinic, pet: v.pet_name, vaccine: v.vaccine, date: fmt.date(v.next_due_at) })}
            onSent={() => markVaccinationReminded(v.vaccination_id)}
          />
          {v.reminder_sent_at && <span className="sent"><Icon name="check" /> {fmt.date(v.reminder_sent_at)}</span>}
        </div>
      </li>
    );
  };

  return (
    <div className="page">
      <PageHead title={fmt.longDay(d)}>
        {canVisit ? (
          <>
            <button className="btn" onClick={() => nav('/intake/new')}><Icon name="clipboard" /> {t('nav.intake')}</button>
            <button className="btn primary" onClick={() => nav('/visits/new')}><Icon name="plus" /> {t('nav.newVisit')}</button>
          </>
        ) : (
          <button className="btn primary" onClick={() => nav('/appointments?new=1')}><Icon name="plus" /> {t('appointments.new')}</button>
        )}
      </PageHead>

      <dl className="strip">
        <div className={waiting.length ? 'hot' : ''}>
          <dt>{t('queue.title')}</dt>
          <dd>{waiting.length}</dd>
          <dd className="sub">{waiting.length ? t('dashboard.waitingSub') : t('queue.empty')}</dd>
        </div>
        <div>
          <dt>{t('dashboard.next')}</dt>
          <dd>{next ? fmt.time(next.scheduled_at) : '—'}</dd>
          <dd className="sub">{next ? <Meta items={[next.pet_name, next.owner_name]} /> : t('dashboard.noneLeft')}</dd>
        </div>
        <div>
          <dt>{t('dashboard.toRemind')}</dt>
          <dd>{unsent}</dd>
          <dd className="sub">{t('dashboard.toRemindSub')}</dd>
        </div>
        <div>
          <dt>{t('dashboard.owed')}</dt>
          <dd>{fmt.money(open.owed)}</dd>
          <dd className="sub"><a href="#/invoices">{t('dashboard.owedSub', { n: open.n })}</a></dd>
        </div>
      </dl>

      <div className="cols">
        <div className="stack">
          <QueueSection />
          <Section
            title={t('dashboard.todayAppts')}
            icon="calendar"
            count={appts.length}
            className="appts"
            actions={<a className="btn ghost sm" href="#/appointments">{t('dashboard.openCalendar')}</a>}
          >
            <ul className="list">
              {appts.length === 0 && <li className="empty">{t('dashboard.noAppts')}</li>}
              {appts.map((a) => (
                <li
                  key={a.id}
                  className={`link ${a.status !== 'SCHEDULED' ? 'past' : ''} ${a.id === next?.id ? 'next' : ''}`}
                  {...rowProps(() => nav(`/appointments?view=day&date=${d}&open=${a.id}`))}
                >
                  <span className="time">{fmt.time(a.scheduled_at)}</span>
                  <PetAvatar species={a.species} size="sm" />
                  <div className="main-col">
                    <b><bdi>{a.pet_name}</bdi></b>
                    <div className="sub"><Meta items={[a.owner_name, t(`visitType.${a.type}`), a.notes]} /></div>
                  </div>
                  <div className="end-col">
                    {a.status === 'SCHEDULED' ? (
                      <WaButton
                        small
                        phone={a.whatsapp || a.phone}
                        label=""
                        text={t('wa.appointment', { owner: a.owner_name, clinic, pet: a.pet_name, date: fmt.date(a.scheduled_at), time: fmt.time(a.scheduled_at) })}
                        onSent={() => markAppointmentReminded(a.id)}
                      />
                    ) : (
                      <StatusBadge ns="apptStatus" value={a.status} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <Section title={t('dashboard.due')} icon="syringe" count={due.length} className="due">
          <ul className="list">
            {due.length === 0 && <li className="empty">{t('dashboard.noDue')}</li>}
            {overdue.length > 0 && <li className="group bad-text"><Badge kind="bad">{overdue.length}</Badge>{t('dashboard.groupOverdue')}</li>}
            {overdue.map(dueRow)}
            {soon.length > 0 && <li className="group"><Badge>{soon.length}</Badge>{t('dashboard.groupSoon')}</li>}
            {soon.map(dueRow)}
          </ul>
        </Section>
      </div>
    </div>
  );
}
