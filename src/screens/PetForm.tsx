import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getOwner, getPet, microchipTaken, savePet, searchOwners, type PetInput } from '../db/repo';
import { Field, PetAvatar, Section, imageToDataUrl } from '../components/ui';
import { PageHead } from '../components/Layout';
import { ALERT_FLAGS, EYE_COLORS, PET_STATUS, SEXES, SPECIES, type EyeColor, type Pet } from '../db/types';
import { eyeHex } from '../lib/vision';
import { today } from '../lib/dates';

export function PetFormPage() {
  const { id, ownerId } = useParams();
  const existing = id ? getPet(id) : undefined;
  const { t, toast } = useApp();
  const nav = useNavigate();
  const [f, setF] = useState<PetInput>(() =>
    existing
      ? strip(existing)
      : { owner_id: ownerId!, name: '', species: 'DOG', breed: '', sex: 'UNKNOWN', is_neutered: 0, date_of_birth: '', dob_is_estimate: 0, color: '', eye_color: null, microchip_no: '', photo_url: null, status: 'ACTIVE', deceased_at: null, notes: '', alert_flags: null, alert_note: '' },
  );
  const [ownerQ, setOwnerQ] = useState('');
  const owners = useQuery(() => (ownerQ.trim().length >= 2 ? searchOwners(ownerQ, 'ACTIVE').slice(0, 8) : []), [ownerQ]);
  const owner = useQuery(() => getOwner(f.owner_id), [f.owner_id]);
  const chipErr = f.microchip_no && microchipTaken(f.microchip_no, id) ? t('pets.microchipTaken') : null;
  const set = <K extends keyof PetInput>(k: K, v: PetInput[K]) => setF({ ...f, [k]: v });

  return (
    <div className="page narrow">
      <PageHead
        title={id ? t('pets.edit') : t('pets.new')}
        crumb={id ? { to: `/pets/${id}`, label: existing?.name ?? '' } : { to: `/owners/${ownerId}`, label: owner?.full_name ?? '' }}
      />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (chipErr) return;
          const savedId = savePet(f, id);
          toast(t('app.saved'));
          nav(`/pets/${savedId}`, { replace: true });
        }}
      >
        <Section title={t('pets.identity')} icon="paw">
        <div className="row photo-row">
          <PetAvatar photo={f.photo_url} species={f.species} />
          <div className="row">
            <label className="btn">
              {t('pets.choosePhoto')}
              <input type="file" accept="image/*" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (file) set('photo_url', await imageToDataUrl(file)); }} />
            </label>
            {f.photo_url && <button type="button" className="btn ghost" onClick={() => set('photo_url', null)}>{t('common.remove')}</button>}
          </div>
        </div>
        <div className="grid g2">
          <Field label={t('pets.name')}>
            <input type="text" value={f.name} onChange={(e) => set('name', e.target.value)} required autoFocus />
          </Field>
          <Field label={t('pets.species')}>
            <select value={f.species} onChange={(e) => set('species', e.target.value as Pet['species'])}>
              {SPECIES.map((s) => <option key={s} value={s}>{t(`species.${s}`)}</option>)}
            </select>
          </Field>
          <Field label={t('pets.breed')} optional>
            <input type="text" value={f.breed ?? ''} onChange={(e) => set('breed', e.target.value)} />
          </Field>
          <Field label={t('pets.sex')}>
            <select value={f.sex} onChange={(e) => set('sex', e.target.value as Pet['sex'])}>
              {SEXES.map((s) => <option key={s} value={s}>{t(`sex.${s}`)}</option>)}
            </select>
          </Field>
        </div>
        </Section>
        <Section title={t('pets.body')} icon="calendar">
        <div className="grid g2">
          <Field label={t('pets.dob')} optional>
            <input type="date" value={f.date_of_birth ?? ''} max={today()} onChange={(e) => set('date_of_birth', e.target.value)} />
          </Field>
          <div className="field low">
            <div className="row">
              <label className="check"><input type="checkbox" checked={!!f.dob_is_estimate} onChange={(e) => set('dob_is_estimate', e.target.checked ? 1 : 0)} /> {t('pets.dobEstimate')}</label>
              <label className="check"><input type="checkbox" checked={!!f.is_neutered} onChange={(e) => set('is_neutered', e.target.checked ? 1 : 0)} /> {t('pets.neutered')}</label>
            </div>
          </div>
          <Field label={t('pets.color')} optional>
            <input type="text" value={f.color ?? ''} onChange={(e) => set('color', e.target.value)} />
          </Field>
          {(f.species === 'DOG' || f.species === 'CAT') && (
            <Field label={t('pets.eyeColor')} optional hint={t('pets.eyeColorHint')}>
              <div className="row nowrap">
                <span className="eye-swatch" style={{ background: f.eye_color ? eyeHex(f.eye_color, 'OD') : 'transparent' }} data-odd={f.eye_color === 'ODD' ? '' : undefined} aria-hidden />
                <select value={f.eye_color ?? ''} onChange={(e) => set('eye_color', (e.target.value || null) as EyeColor | null)}>
                  <option value="">—</option>
                  {EYE_COLORS.map((c) => <option key={c} value={c}>{t(`eyeColor.${c}`)}</option>)}
                </select>
              </div>
            </Field>
          )}
          <Field label={t('pets.microchip')} optional error={chipErr}>
            <input type="text" className="ltr" value={f.microchip_no ?? ''} onChange={(e) => set('microchip_no', e.target.value)} inputMode="numeric" />
          </Field>
        </div>
        </Section>
        <Section title={t('alerts.title')} icon="warn">
          <div className="grid">
          <Field label={t('alerts.flags')} className="alerts-field" hint={t('alerts.hint')} optional group>
            <div className="row">
              {ALERT_FLAGS.map((fl) => {
                const on = (f.alert_flags ?? '').split(',').includes(fl);
                return (
                  <label key={fl} className="check">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => {
                        const cur = new Set((f.alert_flags ?? '').split(',').filter(Boolean));
                        if (e.target.checked) cur.add(fl);
                        else cur.delete(fl);
                        set('alert_flags', ALERT_FLAGS.filter((x) => cur.has(x)).join(',') || null);
                      }}
                    />{' '}
                    {t(`alerts.flag.${fl}`)}
                  </label>
                );
              })}
            </div>
            <input type="text" value={f.alert_note ?? ''} placeholder={t('alerts.notePlaceholder')} aria-label={t('alerts.note')} onChange={(e) => set('alert_note', e.target.value)} />
          </Field>
          <Field label={t('common.notes')} optional>
            <textarea value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
        </Section>
        {id && (
        <Section title={t('pets.ownership')} icon="users">
        <div className="grid g2">
            <Field label={t('pets.status')}>
              <select value={f.status} onChange={(e) => set('status', e.target.value as Pet['status'])}>
                {PET_STATUS.map((s) => <option key={s} value={s}>{t(`petStatus.${s}`)}</option>)}
              </select>
            </Field>
            <Field label={t('pets.owner')} hint={t('pets.transferHint')} group>
              <div className="chosen"><b className="main-col"><bdi>{owner?.full_name}</bdi></b></div>
              <input type="search" value={ownerQ} onChange={(e) => setOwnerQ(e.target.value)} placeholder={t('common.search')} />
              {owners.length > 0 && (
                <div className="picker">
                  {owners.map((o) => (
                    <button type="button" key={o.id} onClick={() => { set('owner_id', o.id); setOwnerQ(''); }}>
                      <b className="main-col"><bdi>{o.full_name}</bdi></b> <span className="muted small ltr">{o.phone}</span>
                    </button>
                  ))}
                </div>
              )}
            </Field>
        </div>
        </Section>
        )}
        <div className="actionbar">
          <button type="button" className="btn" onClick={() => nav(-1)}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={!!chipErr}>{t('common.save')}</button>
        </div>
      </form>
    </div>
  );
}

function strip(p: Pet): PetInput {
  const rest: Record<string, unknown> = { ...p };
  for (const k of ['id', 'owner_name', 'owner_phone', 'owner_whatsapp', 'owner_code', 'tag_token', 'created_at', 'updated_at', 'recall_sent_at']) delete rest[k];
  return rest as unknown as PetInput;
}
