import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp, useQuery } from '../lib/app';
import {
  addAttachment, getAttachmentBytes, getPet, getSettings, lastWeight, markVaccinationReminded, petAppointments, petAttachments,
  petChartMarks, petVaccinations, petVisits, petWeights, visitInvoice, petConsents, shownCode } from '../db/repo';
import { DentalTab } from '../components/DentalChart';
import { VisionTab } from '../components/EyeChart';
import { BodyTab } from '../components/BodyChart';
import { bodyPartName, hasBody, type BodyAnimal } from '../lib/body';
import { splitConditions, toothById, type Animal } from '../lib/dental';
import { ageParts, daysBetween, today } from '../lib/dates';
import { platform } from '../lib/platform';
import { get } from '../db/core';
import { downloadAttachment, serverUrl } from '../sync/engine';
import { Badge, Facts, Field, Icon, Menu, Meta, OwnerCode, PetAlerts, PetAvatar, SavePdfButton, Section, SheetAddress, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { useLatestVaccinations } from '../components/PatientAside';
import { telUrl } from '../lib/whatsapp';
import { ExamSummary, examParts } from '../components/Exam';
import { PetExamTab } from './ExamStats';
import { LabsTab } from './Labs';
import { isImage, useImages } from './Documents';
import { ATTACHMENT_KINDS, type AttachmentKind } from '../db/types';
import { RxArchive } from '../components/RxArchive';
import { RequestsTab } from '../components/RequestsTab';
import { mimeOf } from '../lib/mime';
import { PetPackagesPanel } from './Packages';

type Tab = 'timeline' | 'vaccinations' | 'prescriptions' | 'weight' | 'exam' | 'labs' | 'requests' | 'files' | 'dental' | 'vision' | 'body';
/** The record in four groups, so eleven tabs read as a short, ordered list: the history first, then tests, then the body charts. */
/** Drawings and wide tables get the whole width; the owner and details stay beside the rest. */
const WIDE = new Set<Tab>(['exam', 'dental', 'vision', 'body']);
const TAB_GROUPS: [string, Tab[]][] = [
  ['history', ['timeline', 'vaccinations', 'prescriptions']],
  ['measures', ['weight', 'exam']],
  ['tests', ['labs', 'requests', 'files']],
  ['charts', ['dental', 'vision', 'body']],
];
/** Dental and Vision (change request, 19 Nov 2026) are drawn for dogs and cats only. */
const hasCharts = (species: string) => species === 'DOG' || species === 'CAT';

export function PetRecord() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const askedTab = (sp.get('tab') as Tab) || 'timeline';
  const { t, fmt, canVisit, canIntake, locale } = useApp();
  const nav = useNavigate();
  const pet = useQuery(() => getPet(id), [id]);
  const settings = useQuery(getSettings);
  const weight = useQuery(() => lastWeight(id), [id]);
  const upcoming = useQuery(() => petAppointments(id), [id]);
  const vaccines = useLatestVaccinations(id);
  // On a phone the tabs are one scrolling row: keep the open one in view.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabsRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [askedTab]);
  if (!pet) return <div className="page">{t('common.notFound')}</div>;
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;

  const tabs = new Set<Tab>(['timeline', 'vaccinations', 'prescriptions', 'weight', 'exam', 'labs', 'requests', 'files', ...(hasCharts(pet.species) ? (['dental', 'vision'] as Tab[]) : []), ...(hasBody(pet.species) ? (['body'] as Tab[]) : [])]);
  const tab = tabs.has(askedTab) ? askedTab : 'timeline';

  const due = vaccines[0];
  const dueIn = due ? daysBetween(today(), due.next_due_at!) : 0;
  const next = upcoming[0];
  const active = pet.status === 'ACTIVE';
  const go = (path: string) => () => nav(`/pets/${id}/${path}`);

  return (
    <div className="page">
      <PageHead
        title={pet.name}
        crumb={{ to: `/owners/${pet.owner_id}`, label: pet.owner_name }}
        lead={<PetAvatar photo={pet.photo_url} species={pet.species} />}
        badge={pet.status !== 'ACTIVE' && <><StatusBadge ns="petStatus" value={pet.status} />{pet.deceased_at && <span className="muted small">{fmt.date(pet.deceased_at)}</span>}</>}
        sub={<Meta items={[t(`species.${pet.species}`), pet.breed, t(`sex.${pet.sex}`), !!pet.is_neutered && t('pets.neutered')]} />}
      >
        {canIntake && active && <button className={`btn${canVisit ? '' : ' primary'}`} onClick={go('intake')}><Icon name="clipboard" /> {t('nav.intake')}</button>}
        {canVisit && active && <button className="btn primary" onClick={go('visits/new')}><Icon name="plus" /> {t('nav.newVisit')}</button>}
        {/* Printouts and forms under one button (10 Nov 2026): the header had seven buttons in a row. */}
        <Menu
          icon="print"
          label={t('petRecord.printForms')}
          items={[
            { icon: 'print', label: t('petRecord.printSummary'), onClick: go('print') },
            canVisit && { icon: 'file', label: t('docs.reportButton'), onClick: go('report') },
            { icon: 'syringe', label: t('certificate.button'), onClick: go('certificate') },
            { icon: 'book', label: t('healthRecord.button'), onClick: go('health-record') },
            canVisit && { icon: 'image', label: t('xray.button'), onClick: go('xray-request') },
            canVisit && { icon: 'flask', label: t('labReq.button'), onClick: go('lab-request') },
            active && { icon: 'sign', label: t('consent.button'), onClick: go('consent/new') },
            active && { icon: 'clipboard', label: t('blankReport.button'), onClick: go('blank-report') },
            { icon: 'qr', label: t('tag.button'), onClick: go('tag') },
          ]}
        />
        <button className="btn" onClick={go('edit')}><Icon name="edit" /> {t('common.edit')}</button>
      </PageHead>

      <PetAlerts flags={pet.alert_flags} note={pet.alert_note} className="big" />

      <dl className="strip">
        <div>
          <dt>{t('pets.age')}</dt>
          <dd>{age ? t('pets.ageValue', { y: age.years, m: age.months }) : '—'}</dd>
          <dd className="sub">{pet.date_of_birth ? <Meta items={[fmt.date(pet.date_of_birth), !!pet.dob_is_estimate && t('pets.dobEstimate')]} /> : ''}</dd>
        </div>
        <div>
          <dt>{t('pets.lastWeight')}</dt>
          <dd>{weight ? `${fmt.num(weight.weight_kg, 2)} ${t('common.kg')}` : '—'}</dd>
          <dd className="sub">{weight ? fmt.date(weight.visited_at) : ''}</dd>
        </div>
        <div className={due && dueIn < 0 ? 'hot' : ''}>
          <dt>{t('petRecord.nextVaccine')}</dt>
          <dd>{due ? <bdi>{due.vaccine}</bdi> : '—'}</dd>
          <dd className="sub">{due ? (dueIn < 0 ? t('dashboard.overdue', { n: -dueIn }) : dueIn === 0 ? t('dashboard.dueToday') : fmt.date(due.next_due_at)) : t('petRecord.noVaccinations')}</dd>
        </div>
        <div>
          <dt>{t('petRecord.nextAppt')}</dt>
          <dd>{next ? fmt.weekday(next.scheduled_at) : '—'}</dd>
          <dd className="sub">{next ? <Meta items={[fmt.time(next.scheduled_at), t(`visitType.${next.type}`)]} /> : t('petRecord.noneBooked')}</dd>
        </div>
      </dl>

      <PetPackagesPanel petId={id} />

      <div className="panel">
        <div ref={tabsRef} className="tabs grouped" role="tablist" aria-label={t('petRecord.record')}>
          {TAB_GROUPS.map(([g, list]) => {
            const shown = list.filter((k) => tabs.has(k));
            return shown.length > 0 && (
              <div key={g} className="tab-group" role="presentation">
                <span className="tab-label">{t(`petRecord.group.${g}`)}</span>
                <div>
                  {shown.map((k) => (
                    <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setSp({ tab: k }, { replace: true })}>{t(`petRecord.${k}`)}</button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={WIDE.has(tab) ? 'stack' : 'with-aside'}>
        <div className="stack">
          <div className="panel">
            <div key={tab} className="tab-enter">
              {tab === 'timeline' && <Timeline petId={id} />}
              {tab === 'vaccinations' && <Vaccinations petId={id} />}
              {tab === 'prescriptions' && <RxArchive petId={id} />}
              {tab === 'weight' && <WeightChart petId={id} />}
              {tab === 'exam' && <PetExamTab petId={id} />}
              {tab === 'labs' && <LabsTab petId={id} />}
              {tab === 'requests' && <RequestsTab petId={id} active={active} />}
              {tab === 'files' && <Files petId={id} />}
              {tab === 'dental' && <DentalTab pet={pet} />}
              {tab === 'vision' && <VisionTab pet={pet} />}
              {tab === 'body' && <BodyTab pet={pet} />}
            </div>
          </div>
        </div>

        {!WIDE.has(tab) && <aside className="stack">
          {pet.notes && <p className="note warn">{pet.notes}</p>}
          <Section title={t('pets.owner')} icon="users">
            <div>
              <a href={`#/owners/${pet.owner_id}`}><b><bdi>{pet.owner_name}</bdi></b></a> <OwnerCode code={pet.owner_code} ownerId={pet.owner_id} />
              <div className="muted num"><bdi>{pet.owner_phone}</bdi></div>
            </div>
            <div className="row fill">
              <a className="btn" href={telUrl(pet.owner_phone)}><Icon name="phone" /> {t('common.call')}</a>
              <WaButton
                phone={pet.owner_whatsapp || pet.owner_phone}
                text={t('wa.pet', { owner: pet.owner_name, clinic: locale === 'ar' ? settings.name_ar : settings.name_en, pet: pet.name })}
              />
            </div>
          </Section>
          {(pet.color || pet.eye_color || pet.microchip_no || upcoming.length > 1) && (
            <Section title={t('petRecord.details')} icon="file">
              <Facts className="one" items={[
                [t('pets.color'), pet.color],
                hasCharts(pet.species) && !!pet.eye_color && [t('pets.eyeColor'), t(`eyeColor.${pet.eye_color}`)],
                !!pet.microchip_no && [t('pets.microchip'), <bdi className="code">{pet.microchip_no}</bdi>],
                upcoming.length > 1 && [t('petRecord.upcoming'), <>{upcoming.map((a) => <div key={a.id}><Meta items={[fmt.dateTime(a.scheduled_at), t(`visitType.${a.type}`)]} /></div>)}</>],
              ]} />
            </Section>
          )}
        </aside>}
      </div>
    </div>
  );
}

/** Newest first. Every visit reads in the same order: what was found, why they came, vitals, treatment, drugs, vaccines, follow-up. */
function Timeline({ petId }: { petId: string }) {
  const { t, fmt, canVisit, canIntake } = useApp();
  const nav = useNavigate();
  const visits = useQuery(() => petVisits(petId), [petId]);
  if (!visits.length) return <p className="empty">{t('petRecord.noVisits')}</p>;
  return (
    <ol className="tl">
      {visits.map((v) => {
        const invId = v.invoice_id ?? visitInvoice(v.id);
        const vitals = [
          v.weight_kg != null && `${fmt.num(v.weight_kg, 2)} ${t('common.kg')}`,
          v.temperature_c != null && `${fmt.num(v.temperature_c, 1)} ${t('common.celsius')}`,
          v.heart_rate != null && `${t('petRecord.heart')} ${v.heart_rate}/min`,
          v.resp_rate != null && `${t('petRecord.breathing')} ${v.resp_rate}/min`,
        ].filter(Boolean);
        const intake = v.intake_at && (v.history || v.intake_notes);
        return (
          <li key={v.id} className={v.type === 'EMERGENCY' ? 'emergency' : ''}>
            <div className="when">
              <b>{fmt.date(v.visited_at)}</b>
              <span>{fmt.time(v.visited_at)}</span>
              {v.vet_name && <span><bdi>{v.vet_name}</bdi></span>}
            </div>
            <div className="body">
              <div className="head">
                <div className="main-col">
                  <div className="row tight">
                    <Badge kind={v.type === 'EMERGENCY' ? 'bad' : v.type === 'SURGERY' ? 'warn' : 'info'}>{t(`visitType.${v.type}`)}</Badge>
                    {v.stage !== 'DONE' && <Badge kind="warn">{t(`intake.stage.${v.stage}`)}</Badge>}
                  </div>
                  {v.diagnosis && <h3><bdi>{v.diagnosis}</bdi></h3>}
                </div>
                <div className="row nowrap">
                  <button className="btn ghost sm" onClick={() => nav(invId ? `/invoices/${invId}` : `/invoices/new?visit=${v.id}`)}>
                    <Icon name="receipt" /> {invId ? t('petRecord.invoiced') : t('petRecord.createInvoice')}
                  </button>
                  {v.prescriptions.length > 0 && <button className="btn ghost sm" onClick={() => nav(`/visits/${v.id}/prescription`)}><Icon name="print" /> {t('rxSheet.button')}</button>}
                  {(canVisit || (canIntake && v.stage === 'WAITING')) && <button className="btn ghost sm" onClick={() => nav(v.stage === 'WAITING' ? `/visits/${v.id}/intake` : `/visits/${v.id}/edit`)}><Icon name="edit" /> {t('common.edit')}</button>}
                </div>
              </div>
              <dl className="kv">
                {v.complaint && <div><dt>{t('visits.complaint')}</dt><dd><bdi>{v.complaint}</bdi></dd></div>}
                {intake && (
                  <div>
                    <dt>{t('intake.section')}</dt>
                    <dd>
                      {[v.history, v.intake_notes].filter(Boolean).map((x) => <div key={x}><bdi>{x}</bdi></div>)}
                      <div className="faint small"><Meta items={[v.intake_by_name, v.urgency && v.urgency !== 'ROUTINE' && t(`urgency.${v.urgency}`)]} /></div>
                    </dd>
                  </div>
                )}
                {vitals.length > 0 && <div><dt>{t('petRecord.vitals')}</dt><dd className="num"><Meta items={vitals} /></dd></div>}
                {examParts(v, t).length > 0 && <div><dt>{t('exam.title')}</dt><dd><ExamSummary v={v} /></dd></div>}
                {v.treatment_notes && <div><dt>{t('visits.treatment')}</dt><dd className="pre"><bdi>{v.treatment_notes}</bdi></dd></div>}
                {v.prescriptions.length > 0 && (
                  <div>
                    <dt>{t('visits.prescriptions')}</dt>
                    <dd>{v.prescriptions.map((r) => (
                      <div key={r.id}><b><bdi>{r.drug}</bdi></b> <Meta className="muted" items={[r.dose, r.frequency, r.duration_days && `${r.duration_days} ${t('common.days')}`, r.instructions]} /></div>
                    ))}</dd>
                  </div>
                )}
                {v.vaccinations.length > 0 && (
                  <div>
                    <dt>{t('petRecord.vaccinations')}</dt>
                    <dd>{v.vaccinations.map((x) => (
                      <div key={x.id}><b><bdi>{x.vaccine}</bdi></b> <Meta className="muted" items={[`${t('petRecord.nextDue')} ${fmt.date(x.next_due_at)}`, x.batch_no && `${t('petRecord.batch')} ${x.batch_no}`]} /></div>
                    ))}</dd>
                  </div>
                )}
                {v.follow_up_at && <div><dt>{t('visits.followUp')}</dt><dd>{fmt.dateTime(v.follow_up_at)}</dd></div>}
              </dl>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Vaccinations({ petId }: { petId: string }) {
  const { t, fmt, locale } = useApp();
  const rows = useQuery(() => petVaccinations(petId), [petId]);
  const pet = useQuery(() => getPet(petId), [petId])!;
  const settings = useQuery(getSettings);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  const seen = new Set<string>();
  const d = today();
  if (!rows.length) return <p className="empty">{t('petRecord.noVaccinations')}</p>;
  return (
    <div className="tablewrap">
      <table className="t">
        <thead>
          <tr>
            <th>{t('visits.vaccine')}</th>
            <th className="hide-sm">{t('petRecord.administered')}</th>
            <th>{t('petRecord.nextDue')}</th>
            <th className="hide-sm">{t('petRecord.batch')}</th>
            <th className="r" />
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => {
            const latest = !seen.has(x.vaccine_type_id);
            seen.add(x.vaccine_type_id);
            const n = x.next_due_at ? daysBetween(d, x.next_due_at) : null;
            return (
              <tr key={x.id} className={latest ? '' : 'greyed'}>
                <td><b>{x.vaccine}</b> {latest && <Badge>{t('petRecord.latest')}</Badge>}<div className="only-sm muted small">{t('petRecord.administered')} {fmt.date(x.administered_at)}</div></td>
                <td className="hide-sm">{fmt.date(x.administered_at)}</td>
                <td>
                  {fmt.date(x.next_due_at)}{' '}
                  {latest && n != null && n <= 7 && <Badge kind={n < 0 ? 'bad' : 'warn'}>{n < 0 ? t('dashboard.overdue', { n: -n }) : n === 0 ? t('dashboard.dueToday') : t('dashboard.dueIn', { n })}</Badge>}
                </td>
                <td className="hide-sm ltr">{x.batch_no || '—'}</td>
                <td className="r">
                  {latest && x.next_due_at && pet.status === 'ACTIVE' && (
                    <WaButton
                      small
                      label={t('dashboard.remind')}
                      phone={pet.owner_whatsapp || pet.owner_phone}
                      text={t('wa.vaccination', { owner: pet.owner_name, clinic, pet: pet.name, vaccine: x.vaccine, date: fmt.date(x.next_due_at) })}
                      onSent={() => markVaccinationReminded(x.id)}
                    />
                  )}
                  {x.reminder_sent_at && <div className="sent"><Icon name="check" /> {fmt.date(x.reminder_sent_at)}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WeightChart({ petId }: { petId: string }) {
  const { t, fmt, locale } = useApp();
  const pts = useQuery(() => petWeights(petId), [petId]);
  if (!pts.length) return <p className="empty">{t('petRecord.weightEmpty')}</p>;
  const data = pts.map((p) => ({ x: new Date(p.visited_at).getTime(), kg: p.weight_kg }));
  return (
    <>
      <div className="chart" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 12, right: 20, bottom: 8, left: 0 }}>
            <CartesianGrid stroke="var(--rule)" vertical={false} />
            <XAxis dataKey="x" type="number" scale="time" domain={['dataMin', 'dataMax']} reversed={locale === 'ar'} tickFormatter={(v) => fmt.date(new Date(v).toISOString())} stroke="var(--ink-3)" fontSize={13} />
            <YAxis orientation={locale === 'ar' ? 'right' : 'left'} stroke="var(--ink-3)" fontSize={13} width={44} domain={['auto', 'auto']} unit="" />
            <Tooltip
              labelFormatter={(v) => fmt.date(new Date(Number(v)).toISOString())}
              formatter={(v) => [`${fmt.num(Number(v), 2)} ${t('common.kg')}`, '']}
              contentStyle={{ background: 'var(--bg)', border: '1px solid var(--rule-2)', borderRadius: 6, color: 'var(--ink)' }}
            />
            <Line type="monotone" dataKey="kg" stroke="var(--accent)" strokeWidth={2} dot={{ r: 4, fill: 'var(--accent)' }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table className="t">
        <tbody>
          {[...pts].reverse().map((p) => (
            <tr key={p.visited_at}><td>{fmt.date(p.visited_at)}</td><td className="r num">{fmt.num(p.weight_kg, 2)} {t('common.kg')}</td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** A document icon with its type on a coloured band, as file managers show them: red PDF, blue DOC, green XLS. */
function DocIcon({ name }: { name: string }) {
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  const label = ext === 'jpeg' ? 'JPG' : ext === 'docx' ? 'DOC' : ext === 'xlsx' ? 'XLS' : ext.slice(0, 4).toUpperCase() || 'FILE';
  const colour = ext === 'pdf' ? '#d93025' : /^docx?$/.test(ext) ? '#2b579a' : /^xlsx?$|^csv$/.test(ext) ? '#217346' : /^(png|jpe?g|gif|webp|heic|bmp)$/.test(ext) ? '#8e44ad' : ext === 'dcm' ? '#2e6f73' : '#6b7280';
  return (
    <svg className="doc-icon" viewBox="0 0 48 60" aria-hidden="true">
      <path d="M4 2h28l12 12v42a2 2 0 01-2 2H4a2 2 0 01-2-2V4a2 2 0 012-2z" fill="var(--bg)" stroke="var(--rule-2)" strokeWidth="1.5" />
      <path d="M32 2v10a2 2 0 002 2h10" fill="none" stroke="var(--rule-2)" strokeWidth="1.5" />
      <rect x="0" y="34" width="40" height="15" rx="2" fill={colour} />
      <text x="20" y="45" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff" fontFamily="system-ui, sans-serif">{label}</text>
    </svg>
  );
}

function Files({ petId }: { petId: string }) {
  const { t, fmt, user, toast } = useApp();
  const files = useQuery(() => petAttachments(petId), [petId]);
  // Previews only for pictures already on this computer (no downloads just to draw a tile).
  const localImages = files.filter((a) => isImage(a) && !!get('SELECT 1 FROM attachment_blobs WHERE attachment_id = ?', [a.id]));
  const thumbs = useImages(localImages, true);
  const consents = useQuery(() => petConsents(petId), [petId]);
  const nav = useNavigate();
  const [kind, setKind] = useState<AttachmentKind>('LAB');
  const [fetching, setFetching] = useState<string | null>(null);
  const upload = async () => {
    const f = await platform.pickFile([{ name: 'Files', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'dcm'] }, { name: 'All', extensions: ['*'] }]);
    if (!f) return;
    try {
      addAttachment(petId, { name: f.name, bytes: f.bytes, mime: mimeOf(f.name) }, kind, null, user?.id ?? null);
      toast(t('app.saved'));
    } catch {
      toast(t('petRecord.fileTooLarge'));
    }
  };
  return (
    <div>
      {consents.length > 0 && (
        <section className="consents">
          <h3>{t('consent.forms')}</h3>
          <ul className="list">
            {consents.map((c) => (
              <li key={c.id} className="link" {...rowProps(() => nav(`/consents/${c.id}`))}>
                <div className="main-col">
                  <b>{c.procedure}</b>
                  <div className="sub"><Meta items={c.signed_at ? [fmt.dateTime(c.signed_at), c.signer_name] : [fmt.dateTime(c.sent_at ?? c.created_at)]} /></div>
                </div>
                <Badge kind={c.status === 'SIGNED' ? 'ok' : c.status === 'RECEIVED' ? 'info' : c.status === 'AWAITING' ? 'warn' : undefined}>{t(`consent.status.${c.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="row upload">
        <Field label={t('petRecord.kind')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`attachmentKind.${k}`)}</option>)}
          </select>
        </Field>
        <button className="btn primary" onClick={upload}><Icon name="upload" /> {t('petRecord.upload')}</button>
      </div>
      {files.length === 0 && <p className="empty">{t('petRecord.noFiles')}</p>}
      {/* Files side by side as document tiles (like large icons in Windows), not one wide row each (14 Nov 2026). */}
      <ul className="file-grid">
        {files.map((a) => {
          // Added on another device: the bytes come from the clinic server the first time it is opened here.
          const here = !!get('SELECT 1 FROM attachment_blobs WHERE attachment_id = ?', [a.id]);
          const open = async () => {
            let b = getAttachmentBytes(a.id);
            if (!b && serverUrl()) {
              setFetching(a.id);
              b = await downloadAttachment(a.id).catch(() => null) ?? undefined;
              setFetching(null);
            }
            if (b) platform.openFile(a.file_name, b, a.mime_type ?? 'application/octet-stream');
            else toast(t('petRecord.fileNotHere'));
          };
          return (
            <li key={a.id}>
              <button type="button" className="file-tile" title={a.file_name} onClick={() => void open()}>
                <span className="file-thumb">
                  {isImage(a) && thumbs[a.id] ? <img src={thumbs[a.id]!} alt="" /> : <DocIcon name={a.file_name} />}
                  {fetching === a.id && <span className="file-busy">…</span>}
                  {!here && <span className="file-cloud" title={t('petRecord.onServer')}><Icon name="cloud" /></span>}
                </span>
                <span className="file-name" dir="auto">{a.file_name}</span>
                <span className="file-sub"><Meta items={[t(`attachmentKind.${a.kind}`), fmt.date(a.created_at)]} /></span>
                <span className="file-sub" dir="ltr">{Math.max(1, Math.round((a.size_bytes ?? 0) / 1024))} KB</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}


/** Print / PDF summary of the pet record (A5, print CSS). */
export function PetSummaryPrint() {
  const { id = '' } = useParams();
  const { t, fmt, locale } = useApp();
  const pet = useQuery(() => getPet(id), [id]);
  const visits = useQuery(() => petVisits(id), [id]);
  const vacc = useQuery(() => petVaccinations(id), [id]);
  const marks = useQuery(() => petChartMarks(id), [id]);
  const settings = useQuery(getSettings);
  const nav = useNavigate();
  if (!pet) return null;
  // Dental, eye and body findings that are not "normal" (change requests 19 and 20 Nov), one line each.
  const findings = hasCharts(pet.species) || hasBody(pet.species)
    ? marks.filter((m) => (m.conditions || m.notes) && (m.chart === 'BODY' ? hasBody(pet.species) : hasCharts(pet.species))).map((m) => {
      let where: string;
      if (m.chart === 'BODY') where = bodyPartName(t, pet.species as BodyAnimal, m.part) ?? m.part;
      else if (m.part === 'MOUTH') where = t('dental.general');
      else if (m.part === 'EYES') where = t('vision.general');
      else if (m.chart === 'VISION') {
        const [side, part] = m.part.split('.');
        where = `${t(`vision.part.${part}`)}, ${t(`vision.short${side}`)}`;
      } else {
        const td = toothById(pet.species as Animal, m.part);
        where = td ? `${m.part} ${t(td.deciduous ? 'dental.toothNameBaby' : 'dental.toothName', { where: t(`dental.where.${td.jaw}_${td.side}`), kind: t(`dental.kind.${td.type}${td.ordinal}`) })}` : t(`dental.soft.${m.part}.name`);
      }
      const ns = m.chart === 'BODY' ? 'bodyCond' : m.chart === 'VISION' ? 'eyeCond' : /^\d/.test(m.part) ? 'toothCond' : 'softCond';
      const what = [splitConditions(m.conditions).map((c) => t(`${ns}.${c}`)).join(', '), m.severity ? t(`charts.sev${m.severity}`) : '', m.notes ?? ''].filter(Boolean).join(', ');
      return { id: m.id, chart: m.chart, where, what };
    })
    : [];
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const seen = new Set<string>();
  const latestVacc = vacc.filter((x) => (seen.has(x.vaccine_type_id) ? false : (seen.add(x.vaccine_type_id), true)));
  return (
    <div className="page">
      <div className="row no-print print-bar">
        <button className="btn" onClick={() => nav(-1)}>{t('app.back')}</button>
        <button className="btn primary" onClick={() => platform.print()}><Icon name="print" /> {t('common.print')}</button>
        <SavePdfButton owner={pet.owner_name} pet={pet.name} doc={t('petRecord.summaryTitle')} />
      </div>
      <div className="sheet-wrap">
        <div className="sheet a5">
          <div className="head">
            <div>
              <b style={{ fontSize: 15 }}>{locale === 'ar' ? settings.name_ar : settings.name_en}</b>
              <div style={{ fontSize: 10 }}>{settings.phone && <span className="ltr">{settings.phone}</span>}</div>
            </div>
            {settings.logo_url && <img src={settings.logo_url} alt="" />}
          </div>
          <h2 style={{ marginBottom: 6 }}>{t('petRecord.summaryTitle')} — {pet.name}</h2>
          <table>
            <tbody>
              <tr><td>{t('pets.species')}</td><td>{t(`species.${pet.species}`)}{pet.breed ? `, ${pet.breed}` : ''}</td><td>{t('pets.sex')}</td><td>{t(`sex.${pet.sex}`)}{pet.is_neutered ? `, ${t('pets.neutered')}` : ''}</td></tr>
              <tr><td>{t('pets.dob')}</td><td>{fmt.date(pet.date_of_birth)}{age ? ` (${t('pets.ageValue', { y: age.years, m: age.months })})` : ''}</td><td>{t('pets.microchip')}</td><td className="ltr">{pet.microchip_no || '—'}</td></tr>
              <tr><td>{t('pets.owner')}</td><td>{pet.owner_name}{shownCode(pet.owner_code) ? `, ${pet.owner_code}` : ''}</td><td>{t('owners.phone')}</td><td className="ltr">{pet.owner_phone}</td></tr>
            </tbody>
          </table>
          <h3 style={{ margin: '12px 0 4px' }}>{t('petRecord.vaccinations')}</h3>
          <table>
            <thead><tr><th>{t('visits.vaccine')}</th><th>{t('petRecord.administered')}</th><th>{t('petRecord.nextDue')}</th></tr></thead>
            <tbody>{latestVacc.length ? latestVacc.map((x) => <tr key={x.id}><td>{x.vaccine}</td><td>{fmt.date(x.administered_at)}</td><td>{fmt.date(x.next_due_at)}</td></tr>) : <tr><td colSpan={3}>—</td></tr>}</tbody>
          </table>
          {findings.length > 0 && (
            <>
              <h3 style={{ margin: '12px 0 4px' }}>{t('petRecord.chartFindings')}</h3>
              <table>
                <tbody>{findings.map((f) => <tr key={f.id}><td>{f.where}</td><td>{f.what}</td></tr>)}</tbody>
              </table>
            </>
          )}
          <h3 style={{ margin: '12px 0 4px' }}>{t('petRecord.timeline')}</h3>
          <table>
            <thead><tr><th>{t('common.date')}</th><th>{t('common.type')}</th><th>{t('visits.diagnosis')}</th><th className="r">{t('common.kg')}</th></tr></thead>
            <tbody>
              {visits.slice(0, 12).map((v) => (
                <tr key={v.id}>
                  <td>{fmt.date(v.visited_at)}</td>
                  <td>{t(`visitType.${v.type}`)}</td>
                  <td>{v.diagnosis || v.complaint || '—'}{v.prescriptions.length ? `, ${v.prescriptions.map((r) => r.drug).join(', ')}` : ''}</td>
                  <td className="r">{v.weight_kg != null ? fmt.num(v.weight_kg, 2) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="foot">{fmt.date(new Date().toISOString())}</div>
          <SheetAddress address={settings.address} />
        </div>
      </div>
    </div>
  );
}
