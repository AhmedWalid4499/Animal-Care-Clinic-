import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApp, useQuery } from '../lib/app';
import {
  addAttachment, getAttachmentBytes, getPet, getSettings, lastWeight, markVaccinationReminded, petAppointments, petAttachments,
  petVaccinations, petVisits, petWeights, visitInvoice,
} from '../db/repo';
import { ageParts, daysBetween, today } from '../lib/dates';
import { platform } from '../lib/platform';
import { get } from '../db/core';
import { downloadAttachment, serverUrl } from '../sync/engine';
import { Badge, Facts, Field, Icon, Menu, Meta, PetAvatar, Section, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { useLatestVaccinations } from '../components/PatientAside';
import { telUrl } from '../lib/whatsapp';
import { ATTACHMENT_KINDS, type AttachmentKind } from '../db/types';

type Tab = 'timeline' | 'vaccinations' | 'weight' | 'files';

export function PetRecord() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'timeline';
  const { t, fmt, canVisit, locale } = useApp();
  const nav = useNavigate();
  const pet = useQuery(() => getPet(id), [id]);
  const settings = useQuery(getSettings);
  const weight = useQuery(() => lastWeight(id), [id]);
  const upcoming = useQuery(() => petAppointments(id), [id]);
  const vaccines = useLatestVaccinations(id);
  const counts = useQuery(() => ({ timeline: petVisits(id).length, vaccinations: petVaccinations(id).length, weight: petWeights(id).length, files: petAttachments(id).length }), [id]);
  if (!pet) return <div className="page">{t('common.notFound')}</div>;
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;

  const due = vaccines[0];
  const dueIn = due ? daysBetween(today(), due.next_due_at!) : 0;
  const next = upcoming[0];
  const canRecord = canVisit && pet.status === 'ACTIVE';

  return (
    <div className="page">
      <PageHead
        title={pet.name}
        crumb={{ to: `/owners/${pet.owner_id}`, label: pet.owner_name }}
        lead={<PetAvatar photo={pet.photo_url} species={pet.species} />}
        badge={pet.status !== 'ACTIVE' && <><StatusBadge ns="petStatus" value={pet.status} />{pet.deceased_at && <span className="muted small">{fmt.date(pet.deceased_at)}</span>}</>}
        sub={<Meta items={[t(`species.${pet.species}`), pet.breed, t(`sex.${pet.sex}`), !!pet.is_neutered && t('pets.neutered')]} />}
      >
        {canRecord && (
          <>
            <button className="btn" onClick={() => nav(`/pets/${id}/intake`)}><Icon name="clipboard" /> {t('nav.intake')}</button>
            <button className="btn primary" onClick={() => nav(`/pets/${id}/visits/new`)}><Icon name="plus" /> {t('nav.newVisit')}</button>
          </>
        )}
        <Menu
          iconOnly
          icon="more"
          label={t('common.more')}
          items={[
            { label: t('pets.edit'), icon: 'edit', onClick: () => nav(`/pets/${id}/edit`) },
            { label: t('petRecord.printSummary'), icon: 'print', onClick: () => nav(`/pets/${id}/print`) },
          ]}
        />
      </PageHead>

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

      <div className="with-aside">
        <div className="panel">
          <div className="tabs" role="tablist">
            {(['timeline', 'vaccinations', 'weight', 'files'] as Tab[]).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setSp({ tab: k }, { replace: true })}>
                {t(`petRecord.${k}`)} {counts[k] > 0 && <span className="count">{counts[k]}</span>}
              </button>
            ))}
          </div>
          <div key={tab} className="tab-enter">
            {tab === 'timeline' && <Timeline petId={id} />}
            {tab === 'vaccinations' && <Vaccinations petId={id} />}
            {tab === 'weight' && <WeightChart petId={id} />}
            {tab === 'files' && <Files petId={id} />}
          </div>
        </div>

        <aside className="stack">
          {pet.notes && <p className="note warn">{pet.notes}</p>}
          <Section title={t('pets.owner')} icon="users">
            <div>
              <a href={`#/owners/${pet.owner_id}`}><b><bdi>{pet.owner_name}</bdi></b></a>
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
          {(pet.color || pet.microchip_no || upcoming.length > 1) && (
            <Section title={t('petRecord.details')} icon="file">
              <Facts className="one" items={[
                [t('pets.color'), pet.color],
                !!pet.microchip_no && [t('pets.microchip'), <bdi className="code">{pet.microchip_no}</bdi>],
                upcoming.length > 1 && [t('petRecord.upcoming'), <>{upcoming.map((a) => <div key={a.id}><Meta items={[fmt.dateTime(a.scheduled_at), t(`visitType.${a.type}`)]} /></div>)}</>],
              ]} />
            </Section>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Newest first. Every visit reads in the same order: what was found, why they came, vitals, treatment, drugs, vaccines, follow-up. */
function Timeline({ petId }: { petId: string }) {
  const { t, fmt, canVisit } = useApp();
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
                  {canVisit && <button className="btn ghost sm" onClick={() => nav(v.stage === 'WAITING' ? `/visits/${v.id}/intake` : `/visits/${v.id}/edit`)}><Icon name="edit" /> {t('common.edit')}</button>}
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

function Files({ petId }: { petId: string }) {
  const { t, fmt, user, toast } = useApp();
  const files = useQuery(() => petAttachments(petId), [petId]);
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
      <div className="row upload">
        <Field label={t('petRecord.kind')}>
          <select value={kind} onChange={(e) => setKind(e.target.value as AttachmentKind)}>
            {ATTACHMENT_KINDS.map((k) => <option key={k} value={k}>{t(`attachmentKind.${k}`)}</option>)}
          </select>
        </Field>
        <button className="btn primary" onClick={upload}><Icon name="upload" /> {t('petRecord.upload')}</button>
      </div>
      <ul className="list">
        {files.length === 0 && <li className="empty">{t('petRecord.noFiles')}</li>}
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
            <li key={a.id} className="link" {...rowProps(() => void open())}>
              <span className="avatar sm"><Icon name="file" /></span>
              <div className="main-col">
                <b title={a.file_name}><bdi>{middleTruncate(a.file_name)}</bdi></b>
                <div className="sub"><Meta items={[t(`attachmentKind.${a.kind}`), fmt.date(a.created_at), `${Math.max(1, Math.round((a.size_bytes ?? 0) / 1024))} KB`, !here && t('petRecord.onServer')]} /></div>
              </div>
              <span className="btn sm">{fetching === a.id ? '…' : t('common.open')}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Shorten a long file name in the middle, so its ending (version, extension) stays readable. */
function middleTruncate(name: string, max = 44) {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const tail = Math.min((dot > 0 ? name.length - dot : 0) + 6, max - 4);
  return `${name.slice(0, max - tail - 1)}…${name.slice(name.length - tail)}`;
}

function mimeOf(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dcm: 'application/dicom' } as Record<string, string>)[ext] ?? 'application/octet-stream';
}

/** Print / PDF summary of the pet record (A5, print CSS). */
export function PetSummaryPrint() {
  const { id = '' } = useParams();
  const { t, fmt, locale } = useApp();
  const pet = useQuery(() => getPet(id), [id]);
  const visits = useQuery(() => petVisits(id), [id]);
  const vacc = useQuery(() => petVaccinations(id), [id]);
  const settings = useQuery(getSettings);
  const nav = useNavigate();
  if (!pet) return null;
  const age = pet.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const seen = new Set<string>();
  const latestVacc = vacc.filter((x) => (seen.has(x.vaccine_type_id) ? false : (seen.add(x.vaccine_type_id), true)));
  return (
    <div className="page">
      <div className="row no-print print-bar">
        <button className="btn" onClick={() => nav(-1)}>{t('app.back')}</button>
        <button className="btn primary" onClick={() => platform.print()}><Icon name="print" /> {t('common.print')}</button>
      </div>
      <div className="sheet-wrap">
        <div className="sheet a5">
          <div className="head">
            <div>
              <b style={{ fontSize: 15 }}>{locale === 'ar' ? settings.name_ar : settings.name_en}</b>
              <div style={{ fontSize: 10 }}><Meta items={[settings.address, settings.phone]} /></div>
            </div>
            {settings.logo_url && <img src={settings.logo_url} alt="" />}
          </div>
          <h2 style={{ marginBottom: 6 }}>{t('petRecord.summaryTitle')} — {pet.name}</h2>
          <table>
            <tbody>
              <tr><td>{t('pets.species')}</td><td><Meta items={[t(`species.${pet.species}`), pet.breed]} /></td><td>{t('pets.sex')}</td><td><Meta items={[t(`sex.${pet.sex}`), !!pet.is_neutered && t('pets.neutered')]} /></td></tr>
              <tr><td>{t('pets.dob')}</td><td>{fmt.date(pet.date_of_birth)}{age ? ` (${t('pets.ageValue', { y: age.years, m: age.months })})` : ''}</td><td>{t('pets.microchip')}</td><td className="ltr">{pet.microchip_no || '—'}</td></tr>
              <tr><td>{t('pets.owner')}</td><td>{pet.owner_name}</td><td>{t('owners.phone')}</td><td className="ltr">{pet.owner_phone}</td></tr>
            </tbody>
          </table>
          <h3 style={{ margin: '12px 0 4px' }}>{t('petRecord.vaccinations')}</h3>
          <table>
            <thead><tr><th>{t('visits.vaccine')}</th><th>{t('petRecord.administered')}</th><th>{t('petRecord.nextDue')}</th></tr></thead>
            <tbody>{latestVacc.length ? latestVacc.map((x) => <tr key={x.id}><td>{x.vaccine}</td><td>{fmt.date(x.administered_at)}</td><td>{fmt.date(x.next_due_at)}</td></tr>) : <tr><td colSpan={3}>—</td></tr>}</tbody>
          </table>
          <h3 style={{ margin: '12px 0 4px' }}>{t('petRecord.timeline')}</h3>
          <table>
            <thead><tr><th>{t('common.date')}</th><th>{t('common.type')}</th><th>{t('visits.diagnosis')}</th><th className="r">{t('common.kg')}</th></tr></thead>
            <tbody>
              {visits.slice(0, 12).map((v) => (
                <tr key={v.id}>
                  <td>{fmt.date(v.visited_at)}</td>
                  <td>{t(`visitType.${v.type}`)}</td>
                  <td>{v.diagnosis || v.complaint || '—'}{v.prescriptions.length > 0 && <div><Meta items={v.prescriptions.map((r) => r.drug)} /></div>}</td>
                  <td className="r">{v.weight_kg != null ? fmt.num(v.weight_kg, 2) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="foot">{fmt.date(new Date().toISOString())}</div>
        </div>
      </div>
    </div>
  );
}
