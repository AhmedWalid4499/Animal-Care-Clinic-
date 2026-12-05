import { useNavigate, useParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getPet, getSettings } from '../db/repo';
import { ageParts } from '../lib/dates';
import { platform } from '../lib/platform';
import { Icon } from '../components/ui';
import { VISIT_TYPES } from '../db/types';

/** Body systems on the examination checklist (keys under blankReport.systems in the i18n files). */
const SYSTEMS = ['general', 'mucous', 'eyesEars', 'mouth', 'skin', 'lymph', 'heartLungs', 'abdomen', 'musculo', 'neuro', 'uro'] as const;

const Box = () => <span className="box" aria-hidden />;
const Lines = ({ n }: { n: number }) => <>{Array.from({ length: n }, (_, i) => <div key={i} className="line" />)}</>;
const Rows = ({ n, cols }: { n: number; cols: number }) => (
  <>{Array.from({ length: n }, (_, i) => <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j} />)}</tr>)}</>
);

/**
 * Blank clinical report: a paper form the vet fills in by hand (two A5 pages, print CSS).
 * `/pets/:id/blank-report` fills in the pet and owner details; `/reports/blank` leaves everything blank.
 * Nothing is written to the database.
 */
export function BlankReportPrint() {
  const { id } = useParams();
  const { t, fmt, locale } = useApp();
  const nav = useNavigate();
  const pet = useQuery(() => (id ? getPet(id) : undefined), [id]);
  const s = useQuery(getSettings);
  if (id && !pet) return <div className="page">{t('common.notFound')}</div>;
  const age = pet?.date_of_birth ? ageParts(pet.date_of_birth) : null;
  const clinic = locale === 'ar' ? s.name_ar : s.name_en;
  const pageNo = (n: number) => (
    <div className="foot">
      {clinic}{s.phone && <> · <span className="ltr">{s.phone}</span></>} · {t('blankReport.page', { n, total: 2 })}
    </div>
  );

  return (
    <div className="page">
      <div className="row no-print" style={{ marginBottom: 14 }}>
        <button className="btn" onClick={() => nav(-1)}>{t('app.back')}</button>
        <button className="btn primary" onClick={() => platform.print()}><Icon name="print" /> {t('common.print')}</button>
        <span className="muted small">{t('blankReport.hint')}</span>
      </div>
      <div className="sheet-wrap stack">
        {/* ---- page 1: patient, vital signs, complaint, examination ---- */}
        <div className="sheet a5 blank p1">
          <div className="head">
            <div>
              <b style={{ fontSize: 15 }}>{clinic}</b>
              <div style={{ fontSize: 10 }}>{s.address} {s.phone && <span className="ltr">· {s.phone}</span>}</div>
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
                <td>{pet ? `${t(`species.${pet.species}`)}${pet.breed ? ` · ${pet.breed}` : ''}` : ''}</td>
              </tr>
              <tr>
                <td className="lbl">{t('pets.sex')}</td>
                <td>
                  {pet ? (
                    `${t(`sex.${pet.sex}`)}${pet.is_neutered ? ` · ${t('pets.neutered')}` : ''}`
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
                <td className="lbl">{t('pets.owner')}</td><td>{pet?.owner_name}</td>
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

          <h3>{t('blankReport.exam')}</h3>
          <table className="exam">
            <thead>
              <tr><th>{t('blankReport.system')}</th><th className="c">{t('blankReport.normal')}</th><th className="c">{t('blankReport.abnormal')}</th><th>{t('blankReport.findings')}</th></tr>
            </thead>
            <tbody>
              {SYSTEMS.map((k) => (
                <tr key={k}><td>{t(`blankReport.systems.${k}`)}</td><td className="c"><Box /></td><td className="c"><Box /></td><td /></tr>
              ))}
            </tbody>
          </table>
          {pageNo(1)}
        </div>

        {/* ---- page 2: diagnosis, treatment, prescriptions, vaccinations, follow-up, signature ---- */}
        <div className="sheet a5 blank p2">
          <div className="inline strip">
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

          <div className="inline" style={{ marginTop: 10 }}>
            <span>{t('visits.followUp')}</span><span className="fill" />
          </div>

          <h3>{t('common.notes')}</h3>
          <Lines n={2} />

          <div className="inline sign">
            <span className="spacer" />
            <span>{t('blankReport.signature')}</span><span className="fill wide" />
          </div>
          {pageNo(2)}
        </div>
      </div>
    </div>
  );
}
