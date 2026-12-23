// Blank clinical report (5 Dec 2026, change request): a paper form the vet fills in by hand, two A5 pages (front and
// back of one sheet; on A4 paper each page is scaled up like the other A5 documents). Nothing is saved.
//   page 1: patient, visit type, vital signs, complaint and history, and the physical examination with the same
//           findings as the visit form (components/Exam.tsx), so the paper copies straight into the app
//   page 2: diagnosis, treatment, prescriptions, vaccinations given, follow-up, notes and the vet's signature
// /pets/:id/blank-report writes the pet and owner (or "Blank" leaves them empty); /reports/blank is fully blank.
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getPet, getSettings, shownCode } from '../db/repo';
import { ageParts } from '../lib/dates';
import { platform } from '../lib/platform';
import { Icon, SavePdfButton, SheetAddress } from '../components/ui';
import { ANAL_GLAND_STATES, GLAND_STATES, MUCOUS_MEMBRANES, NAIL_STATES, VISIT_TYPES, YES_NO } from '../db/types';

const Box = () => <span className="box" aria-hidden />;
const Lines = ({ n }: { n: number }) => <>{Array.from({ length: n }, (_, i) => <div key={i} className="line" />)}</>;
const Rows = ({ n, cols }: { n: number; cols: number }) => (
  <>{Array.from({ length: n }, (_, i) => <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j} />)}</tr>)}</>
);

export function BlankReportPrint() {
  const { id } = useParams();
  const { t, fmt, locale } = useApp();
  const nav = useNavigate();
  const [empty, setEmpty] = useState(false);
  const found = useQuery(() => (id ? getPet(id) : undefined), [id]);
  const s = useQuery(getSettings);
  if (id && !found) return <div className="page">{t('common.notFound')}</div>;
  const pet = empty ? undefined : found;
  const age = pet?.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const clinic = locale === 'ar' ? s.name_ar : s.name_en;
  const checks = (ns: string, options: readonly string[]) => (
    <span className="checks tight">{options.map((o) => <span key={o}><Box />{t(`exam.${ns}.${o}`)}</span>)}</span>
  );
  const pageNo = (n: number) => <div className="foot">{t('blankReport.page', { n, total: 2 })}</div>;

  return (
    <div className="page">
      <div className="row no-print" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
        <button className="btn" onClick={() => nav(-1)}>{t('app.back')}</button>
        {found && (
          <div className="seg" role="group" aria-label={t('healthRecord.mode')}>
            <button type="button" className={!empty ? 'on' : ''} onClick={() => setEmpty(false)}>{t('healthRecord.filled')}</button>
            <button type="button" className={empty ? 'on' : ''} onClick={() => setEmpty(true)}>{t('healthRecord.blank')}</button>
          </div>
        )}
        <span className="spacer" />
        <button className="btn primary print-btn" onClick={() => platform.print()}><Icon name="print" /> {t('common.print')}</button>
        <SavePdfButton owner={pet?.owner_name} pet={pet?.name} doc={t('blankReport.title')} />
      </div>
      <p className="muted no-print" style={{ maxWidth: '75ch' }}>{t('blankReport.hint')}</p>
      <div className="sheet-wrap stack">
        {/* ---- page 1: patient, vital signs, complaint, physical examination ---- */}
        <div className="sheet a5 blank p1">
          <div className="head">
            <div>
              <b style={{ fontSize: 15 }}>{clinic}</b>
              <div style={{ fontSize: 10 }}>{s.phone && <span className="ltr">{s.phone}</span>}</div>
            </div>
            {s.logo_url && <img src={s.logo_url} alt="" />}
          </div>
          <div className="inline">
            <h2>{t('blankReport.title')}</h2>
            <span className="spacer" />
            <span>{t('common.date')}</span><span className="fill" />
            <span>{t('visits.vet')}</span><span className="fill wide" />
          </div>
          <div className="checks">
            <b>{t('visits.type')}:</b>
            {VISIT_TYPES.map((v) => <span key={v}><Box />{t(`visitType.${v}`)}</span>)}
          </div>

          <table className="pt">
            <tbody>
              <tr>
                <td className="lbl">{t('pets.name')}</td><td><b>{pet?.name}</b></td>
                <td className="lbl">{t('pets.species')} / {t('pets.breed')}</td>
                <td>{pet ? `${t(`species.${pet.species}`)}${pet.breed ? `, ${pet.breed}` : ''}` : ''}</td>
              </tr>
              <tr>
                <td className="lbl">{t('pets.sex')}</td>
                <td>
                  {pet ? (
                    `${t(`sex.${pet.sex}`)}${pet.is_neutered ? `, ${t('pets.neutered')}` : ''}`
                  ) : (
                    <span className="checks tight"><span><Box />{t('sex.MALE')}</span><span><Box />{t('sex.FEMALE')}</span><span><Box />{t('pets.neutered')}</span></span>
                  )}
                </td>
                <td className="lbl">{t('blankReport.ageOrDob')}</td>
                <td>{pet?.date_of_birth ? `${fmt.date(pet.date_of_birth)}${age ? ` (${t('pets.ageValue', { y: age.years, m: age.months })})` : ''}` : ''}</td>
              </tr>
              <tr>
                <td className="lbl">{t('pets.color')}</td><td>{pet?.color}</td>
                <td className="lbl">{t('pets.microchip')}</td><td className="ltr">{pet?.microchip_no}</td>
              </tr>
              <tr>
                <td className="lbl">{t('pets.owner')}</td>
                <td>{pet?.owner_name}{pet && shownCode(pet.owner_code) ? <span className="ltr">, {pet.owner_code}</span> : null}</td>
                <td className="lbl">{t('owners.phone')}</td><td className="ltr">{pet?.owner_phone}</td>
              </tr>
            </tbody>
          </table>

          <div className="vitals">
            {[t('visits.weight'), t('visits.temperature'), t('intake.heartRate'), t('intake.respRate')].map((l) => (
              <div key={l}><span>{l}</span><span className="fill" /></div>
            ))}
          </div>

          <h3>{t('blankReport.complaintHistory')}</h3>
          <Lines n={3} />

          <h3>{t('exam.title')}</h3>
          <table className="exam">
            <tbody>
              <tr><td>{t('exam.bp')}</td><td><span className="inline" dir="ltr"><span className="fill" /> / <span className="fill" /> mmHg</span></td></tr>
              <tr><td>{t('exam.mucous_membrane.label')}</td><td>{checks('mucous_membrane', MUCOUS_MEMBRANES)}</td></tr>
              <tr><td>{t('exam.eyes')}</td><td /></tr>
              <tr><td>{t('exam.skinCoat')}</td><td /></tr>
              <tr><td>{t('exam.glands.label')}</td><td><span className="inline">{checks('glands', GLAND_STATES)}<span>{t('exam.glandsNote')}</span><span className="fill grow" /></span></td></tr>
              <tr>
                <td>{t('exam.anal_glands.label')}</td>
                <td><span className="inline">{checks('anal_glands', ANAL_GLAND_STATES)}<span className="spacer" /><b className="sub-label">{t('exam.nails.label')}</b>{checks('nails', NAIL_STATES)}</span></td>
              </tr>
              <tr><td>{t('exam.fleas_ticks.label')}</td><td>{checks('fleas_ticks', YES_NO)}</td></tr>
              <tr><td>{t('blankReport.otherFindings')}</td><td /></tr>
              <tr><td /><td /></tr>
            </tbody>
          </table>
          {pageNo(1)}
        </div>

        {/* ---- page 2: diagnosis, treatment, prescriptions, vaccinations, follow-up, signature ---- */}
        <div className="sheet a5 blank p2">
          <div className="inline page-strip">
            <b>{t('blankReport.title')}</b>
            <span className="spacer" />
            <span>{t('pets.name')}</span>{pet ? <b>{pet.name}</b> : <span className="fill wide" />}
            <span>{t('common.date')}</span><span className="fill" />
          </div>

          <h3>{t('visits.diagnosis')}</h3>
          <Lines n={3} />

          <h3>{t('visits.treatment')}</h3>
          <Lines n={3} />

          <h3>{t('visits.prescriptions')}</h3>
          <table className="ruled">
            <thead>
              <tr><th style={{ width: '30%' }}>{t('visits.drug')}</th><th>{t('visits.dose')}</th><th>{t('visits.frequency')}</th><th style={{ width: '10%' }}>{t('visits.durationDays')}</th><th style={{ width: '28%' }}>{t('visits.instructions')}</th></tr>
            </thead>
            <tbody><Rows n={5} cols={5} /></tbody>
          </table>

          <h3>{t('visits.vaccinationsGiven')}</h3>
          <table className="ruled">
            <thead>
              <tr><th style={{ width: '45%' }}>{t('visits.vaccine')}</th><th>{t('visits.batch')}</th><th>{t('visits.nextDue')}</th></tr>
            </thead>
            <tbody><Rows n={2} cols={3} /></tbody>
          </table>

          <div className="inline" style={{ marginTop: 9 }}>
            <span>{t('visits.followUp')}</span><span className="fill" />
          </div>

          <h3>{t('common.notes')}</h3>
          <Lines n={2} />

          <div className="inline sign">
            <span className="spacer" />
            <span>{t('blankReport.signature')}</span><span className="fill wide" />
          </div>
          {pageNo(2)}
          <SheetAddress address={s.address} />
        </div>
      </div>
    </div>
  );
}
