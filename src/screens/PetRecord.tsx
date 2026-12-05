import { useState } from 'react';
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
import { Badge, Field, Icon, MenuButton, OwnerCode, PetAlerts, PetAvatar, SavePdfButton, StatusBadge, WaButton, SheetAddress } from '../components/ui';
import { PageHead } from '../components/Layout';
import { ExamSummary } from '../components/Exam';
import { PetExamTab } from './ExamStats';
import { LabsTab } from './Labs';
import { isImage, useImages } from './Documents';
import { ATTACHMENT_KINDS, type AttachmentKind } from '../db/types';
import { RxArchive } from '../components/RxArchive';
import { RequestsTab } from '../components/RequestsTab';
import { mimeOf } from '../lib/mime';
import { PetPackagesPanel } from './Packages';

type Tab = 'timeline' | 'vaccinations' | 'prescriptions' | 'weight' | 'exam' | 'labs' | 'requests' | 'files' | 'dental' | 'vision' | 'body';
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
  if (!pet) return <div className="page">{t('common.notFound')}</div>;
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const tabs: Tab[] = ['timeline', 'vaccinations', 'prescriptions', 'weight', 'exam', 'labs', 'requests', 'files', ...(hasCharts(pet.species) ? (['dental', 'vision'] as Tab[]) : []), ...(hasBody(pet.species) ? (['body'] as Tab[]) : [])];
  const tab = tabs.includes(askedTab) ? askedTab : 'timeline';

  return (
    <div className="page">
      <PageHead title={pet.name} crumb={{ to: `/owners/${pet.owner_id}`, label: pet.owner_name }}>
        <WaButton
          phone={pet.owner_whatsapp || pet.owner_phone}
          text={t('wa.pet', { owner: pet.owner_name, clinic: locale === 'ar' ? settings.name_ar : settings.name_en, pet: pet.name })}
        />
        {/* Printouts and forms under one button (10 Nov 2026): the header had seven buttons in a row. */}
        <MenuButton
          icon="print"
          label={t('petRecord.printForms')}
          items={[
            { icon: 'print', label: t('petRecord.printSummary'), onClick: () => nav(`/pets/${id}/print`) },
            { icon: 'print', label: t('certificate.button'), onClick: () => nav(`/pets/${id}/certificate`) },
            { icon: 'print', label: t('healthRecord.button'), onClick: () => nav(`/pets/${id}/health-record`) },
            ...(pet.status === 'ACTIVE' ? [{ icon: 'file', label: t('blankReport.button'), onClick: () => nav(`/pets/${id}/blank-report`) }] : []),
            { icon: 'qr', label: t('tag.button'), onClick: () => nav(`/pets/${id}/tag`) },
            ...(canVisit ? [
              { icon: 'file', label: t('docs.reportButton'), onClick: () => nav(`/pets/${id}/report`) },
              { icon: 'clipboard', label: t('xray.button'), onClick: () => nav(`/pets/${id}/xray-request`) },
              { icon: 'clipboard', label: t('labReq.button'), onClick: () => nav(`/pets/${id}/lab-request`) },
            ] : []),
            ...(pet.status === 'ACTIVE' ? [{ icon: 'edit', label: t('consent.button'), onClick: () => nav(`/pets/${id}/consent/new`) }] : []),
          ]}
        />
        <button className="btn" onClick={() => nav(`/pets/${id}/edit`)}><Icon name="edit" /> {t('common.edit')}</button>
        {canIntake && pet.status === 'ACTIVE' && (
          <button className={`btn${canVisit ? '' : ' primary'}`} onClick={() => nav(`/pets/${id}/intake`)}><Icon name="clipboard" /> {t('nav.intake')}</button>
        )}
        {canVisit && pet.status === 'ACTIVE' && (
          <button className="btn primary" onClick={() => nav(`/pets/${id}/visits/new`)}><Icon name="plus" /> {t('nav.newVisit')}</button>
        )}
      </PageHead>

      <PetAlerts flags={pet.alert_flags} note={pet.alert_note} className="big" />
      <div className={`record ${pet.status !== 'ACTIVE' ? 'greyed' : ''}`} style={{ gridTemplateColumns: 'auto 1fr' }}>
        <PetAvatar photo={pet.photo_url} species={pet.species} />
        <div>
          <div className="row">
            <b style={{ fontSize: 18 }}>{t(`species.${pet.species}`)}{pet.breed ? ` · ${pet.breed}` : ''}</b>
            <StatusBadge ns="petStatus" value={pet.status} />
            {pet.status === 'DECEASED' && pet.deceased_at && <span className="muted small">{fmt.date(pet.deceased_at)}</span>}
          </div>
          <div className="facts">
            <div><span>{t('pets.sex')}</span><b>{t(`sex.${pet.sex}`)}{pet.is_neutered ? ` · ${t('pets.neutered')}` : ''}</b></div>
            <div>
              <span>{t('pets.age')}</span>
              <b>{age ? `${t('pets.ageValue', { y: age.years, m: age.months })}${pet.dob_is_estimate ? ` (${t('pets.dobEstimate')})` : ''}` : '—'}</b>
            </div>
            <div><span>{t('pets.dob')}</span><b>{fmt.date(pet.date_of_birth)}</b></div>
            <div><span>{t('pets.color')}</span><b>{pet.color || '—'}</b></div>
            {hasCharts(pet.species) && <div><span>{t('pets.eyeColor')}</span><b>{pet.eye_color ? t(`eyeColor.${pet.eye_color}`) : '—'}</b></div>}
            <div><span>{t('pets.microchip')}</span><b className="ltr num">{pet.microchip_no || '—'}</b></div>
            <div><span>{t('pets.lastWeight')}</span><b className="num">{weight ? `${fmt.num(weight.weight_kg, 2)} ${t('common.kg')}` : '—'}</b></div>
            <div><span>{t('pets.owner')}</span><b><a href={`#/owners/${pet.owner_id}`}>{pet.owner_name}</a> <OwnerCode code={pet.owner_code} ownerId={pet.owner_id} /> <span className="ltr muted small">{pet.owner_phone}</span></b></div>
          </div>
          {pet.notes && <p className="note" style={{ marginTop: 12, marginBottom: 0 }}>{pet.notes}</p>}
          {upcoming.length > 0 && (
            <p className="small muted" style={{ marginBottom: 0 }}>
              {t('petRecord.upcoming')}: {upcoming.map((a) => `${fmt.dateTime(a.scheduled_at)} (${t(`visitType.${a.type}`)})`).join(' · ')}
            </p>
          )}
        </div>
      </div>

      <PetPackagesPanel petId={id} />

      <div className="tabs" role="tablist">
        {tabs.map((k) => (
          <button key={k} role="tab" className={tab === k ? 'on' : ''} onClick={() => setSp({ tab: k }, { replace: true })}>
            {t(`petRecord.${k}`)}
          </button>
        ))}
      </div>
      <div key={tab} className="tab-enter">
        {tab === 'timeline' && <Timeline petId={id} />}
        {tab === 'vaccinations' && <Vaccinations petId={id} />}
        {tab === 'prescriptions' && <RxArchive petId={id} />}
        {tab === 'weight' && <WeightChart petId={id} />}
        {tab === 'exam' && <PetExamTab petId={id} />}
        {tab === 'labs' && <LabsTab petId={id} />}
        {tab === 'requests' && <RequestsTab petId={id} active={pet.status === 'ACTIVE'} />}
        {tab === 'files' && <Files petId={id} />}
        {tab === 'dental' && <DentalTab pet={pet} />}
        {tab === 'vision' && <VisionTab pet={pet} />}
        {tab === 'body' && <BodyTab pet={pet} />}
      </div>
    </div>
  );
}

function Timeline({ petId }: { petId: string }) {
  const { t, fmt, canVisit, canIntake } = useApp();
  const nav = useNavigate();
  const visits = useQuery(() => petVisits(petId), [petId]);
  if (!visits.length) return <p className="empty">{t('petRecord.noVisits')}</p>;
  return (
    <ul className="tl">
      {visits.map((v) => {
        const invId = v.invoice_id ?? visitInvoice(v.id);
        return (
          <li key={v.id}>
            <div className="when">
              <b>{fmt.date(v.visited_at)}</b>
              <span>{fmt.time(v.visited_at)}{v.vet_name ? ` · ${v.vet_name}` : ''}</span>
            </div>
            <div className="body">
              <div className="row">
                <Badge kind={v.type === 'EMERGENCY' ? 'bad' : v.type === 'SURGERY' ? 'warn' : 'info'}>{t(`visitType.${v.type}`)}</Badge>
                {v.stage !== 'DONE' && <Badge kind="warn">{t(`intake.stage.${v.stage}`)}</Badge>}
                {v.diagnosis && <b>{v.diagnosis}</b>}
                <span className="spacer" />
                {invId ? (
                  <button className="btn ghost sm" onClick={() => nav(`/invoices/${invId}`)}><Icon name="receipt" /> {t('petRecord.invoiced')}</button>
                ) : (
                  <button className="btn ghost sm" onClick={() => nav(`/invoices/new?visit=${v.id}`)}><Icon name="receipt" /> {t('petRecord.createInvoice')}</button>
                )}
                {v.prescriptions.length > 0 && <button className="btn ghost sm" onClick={() => nav(`/visits/${v.id}/prescription`)}><Icon name="print" /> {t('rxSheet.button')}</button>}
                {(canVisit || (canIntake && v.stage === 'WAITING')) && <button className="btn ghost sm" onClick={() => nav(v.stage === 'WAITING' ? `/visits/${v.id}/intake` : `/visits/${v.id}/edit`)}><Icon name="edit" /> {t('common.edit')}</button>}
              </div>
              {v.complaint && <p><span className="muted">{t('visits.complaint')}:</span> {v.complaint}</p>}
              {v.intake_at && (v.history || v.intake_notes) && (
                <p className="small">
                  <span className="muted">🩺 {t('intake.section')} ({v.intake_by_name ?? '—'}{v.urgency && v.urgency !== 'ROUTINE' ? ` · ${t(`urgency.${v.urgency}`)}` : ''}):</span>{' '}
                  {[v.history, v.intake_notes].filter(Boolean).join(' · ')}
                </p>
              )}
              <div className="kv">
                {v.weight_kg != null && <span>⚖ {fmt.num(v.weight_kg, 2)} {t('common.kg')}</span>}
                {v.temperature_c != null && <span>🌡 {fmt.num(v.temperature_c, 1)} {t('common.celsius')}</span>}
                {v.heart_rate != null && <span>♥ {v.heart_rate}/min</span>}
                {v.resp_rate != null && <span>🫁 {v.resp_rate}/min</span>}
                {v.follow_up_at && <span>↻ {t('visits.followUp')}: {fmt.dateTime(v.follow_up_at)}</span>}
              </div>
              <ExamSummary v={v} />
              {v.treatment_notes && <p className="small">{v.treatment_notes}</p>}
              {(v.prescriptions.length > 0 || v.vaccinations.length > 0) && (
                <ul className="rx">
                  {v.prescriptions.map((r) => (
                    <li key={r.id}>💊 <b>{r.drug}</b> {[r.dose, r.frequency, r.duration_days ? `${r.duration_days} ${t('common.days')}` : null, r.instructions].filter(Boolean).join(' · ')}</li>
                  ))}
                  {v.vaccinations.map((x) => (
                    <li key={x.id}>💉 <b>{x.vaccine}</b> · {t('petRecord.nextDue')} {fmt.date(x.next_due_at)}{x.batch_no ? ` · ${t('petRecord.batch')} ${x.batch_no}` : ''}</li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ul>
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
            <th>{t('petRecord.administered')}</th>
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
                <td><b>{x.vaccine}</b> {latest && <Badge>{t('petRecord.latest')}</Badge>}</td>
                <td>{fmt.date(x.administered_at)}</td>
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
                  {x.reminder_sent_at && <div className="faint small">✓ {fmt.date(x.reminder_sent_at)}</div>}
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
            <XAxis dataKey="x" type="number" scale="time" domain={['dataMin', 'dataMax']} reversed={locale === 'ar'} tickFormatter={(v) => fmt.date(new Date(v).toISOString())} stroke="var(--ink-3)" fontSize={12} />
            <YAxis orientation={locale === 'ar' ? 'right' : 'left'} stroke="var(--ink-3)" fontSize={12} width={44} domain={['auto', 'auto']} unit="" />
            <Tooltip
              labelFormatter={(v) => fmt.date(new Date(Number(v)).toISOString())}
              formatter={(v) => [`${fmt.num(Number(v), 2)} ${t('common.kg')}`, '']}
              contentStyle={{ background: 'var(--bg)', border: '1px solid var(--rule-2)', borderRadius: 4 }}
            />
            <Line type="monotone" dataKey="kg" stroke="var(--accent)" strokeWidth={2} dot={{ r: 4, fill: 'var(--accent)' }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table className="t" style={{ marginTop: 10 }}>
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
        <section className="section consents">
          <header><h2>✍ {t('consent.forms')}</h2><span className="count">{consents.length}</span></header>
          <ul className="list">
            {consents.map((c) => (
              <li key={c.id} className="link" onClick={() => nav(`/consents/${c.id}`)}>
                <div className="main-col">
                  <b>{c.procedure}</b>
                  <div className="sub">{c.signed_at ? `${fmt.dateTime(c.signed_at)} · ${c.signer_name ?? ''}` : fmt.dateTime(c.sent_at ?? c.created_at)}</div>
                </div>
                <Badge kind={c.status === 'SIGNED' ? 'ok' : c.status === 'RECEIVED' ? 'info' : c.status === 'AWAITING' ? 'warn' : undefined}>{t(`consent.status.${c.status}`)}</Badge>
                <Icon name="print" />
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="row" style={{ margin: '14px 0' }}>
        <Field label={t('petRecord.kind')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`attachmentKind.${k}`)}</option>)}
          </select>
        </Field>
        <button className="btn primary" style={{ alignSelf: 'flex-end' }} onClick={upload}><Icon name="file" /> {t('petRecord.upload')}</button>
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
                  {!here && <span className="file-cloud" title={t('petRecord.onServer')}>☁</span>}
                </span>
                <span className="file-name" dir="auto">{a.file_name}</span>
                <span className="file-sub">{t(`attachmentKind.${a.kind}`)} · {fmt.date(a.created_at)}</span>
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
        where = `${t(`vision.part.${part}`)} · ${t(`vision.short${side}`)}`;
      } else {
        const td = toothById(pet.species as Animal, m.part);
        where = td ? `${m.part} ${t(td.deciduous ? 'dental.toothNameBaby' : 'dental.toothName', { where: t(`dental.where.${td.jaw}_${td.side}`), kind: t(`dental.kind.${td.type}${td.ordinal}`) })}` : t(`dental.soft.${m.part}.name`);
      }
      const ns = m.chart === 'BODY' ? 'bodyCond' : m.chart === 'VISION' ? 'eyeCond' : /^\d/.test(m.part) ? 'toothCond' : 'softCond';
      const what = [splitConditions(m.conditions).map((c) => t(`${ns}.${c}`)).join(', '), m.severity ? t(`charts.sev${m.severity}`) : '', m.notes ?? ''].filter(Boolean).join(' · ');
      return { id: m.id, chart: m.chart, where, what };
    })
    : [];
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const seen = new Set<string>();
  const latestVacc = vacc.filter((x) => (seen.has(x.vaccine_type_id) ? false : (seen.add(x.vaccine_type_id), true)));
  return (
    <div className="page">
      <div className="row no-print" style={{ marginBottom: 14 }}>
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
              <tr><td>{t('pets.species')}</td><td>{t(`species.${pet.species}`)}{pet.breed ? ` · ${pet.breed}` : ''}</td><td>{t('pets.sex')}</td><td>{t(`sex.${pet.sex}`)}{pet.is_neutered ? ` · ${t('pets.neutered')}` : ''}</td></tr>
              <tr><td>{t('pets.dob')}</td><td>{fmt.date(pet.date_of_birth)}{age ? ` (${t('pets.ageValue', { y: age.years, m: age.months })})` : ''}</td><td>{t('pets.microchip')}</td><td className="ltr">{pet.microchip_no || '—'}</td></tr>
              <tr><td>{t('pets.owner')}</td><td>{pet.owner_name}{shownCode(pet.owner_code) ? ` · ${pet.owner_code}` : ''}</td><td>{t('owners.phone')}</td><td className="ltr">{pet.owner_phone}</td></tr>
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
                <tbody>{findings.map((f) => <tr key={f.id}><td>{f.chart === 'DENTAL' ? '🦷' : f.chart === 'VISION' ? '👁' : '🐾'} {f.where}</td><td>{f.what}</td></tr>)}</tbody>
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
                  <td>{v.diagnosis || v.complaint || '—'}{v.prescriptions.length ? ` · 💊 ${v.prescriptions.map((r) => r.drug).join(', ')}` : ''}</td>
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
