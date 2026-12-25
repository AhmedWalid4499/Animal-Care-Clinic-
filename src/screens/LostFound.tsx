// Lost & found (14 Nov 2026, schema v18): someone scanned a pet's collar tag and pressed Alert. The clinic server writes
// the report (with the finder's location if they allowed it) and notifies everyone; here the clinic sees them, calls the
// owner or the finder, opens the map, and marks a report handled. Also: the pet's collar tag (create, print, replace).
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { createPetTag, disablePetTag, foundReports, getPet, getSettings, markFoundHandled, replacePetTag } from '../db/repo';
import { platform } from '../lib/platform';
import { telUrl } from '../lib/whatsapp';
import { PageHead } from '../components/Layout';
import { Badge, Confirm, Icon, OwnerCode, PetAvatar, SavePdfButton, WaButton } from '../components/ui';
import { QrCode } from '../components/OwnerPage';
import { publicBase } from '../lib/site';

const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

export function LostFound() {
  const { t, fmt, user, locale } = useApp();
  const [sp] = useSearchParams();
  const open = sp.get('open');
  const reports = useQuery(foundReports);
  const settings = useQuery(getSettings);
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;
  return (
    <div className="page">
      <PageHead title={t('lostFound.title')} sub={t('lostFound.sub')} />
      <ul className="list found-list">
        {reports.length === 0 && <li className="empty">{t('lostFound.none')}</li>}
        {reports.map((r) => (
          <li key={r.id} className={`found-item ${r.status === 'NEW' ? 'new' : 'handled'} ${open === r.id ? 'open' : ''}`}>
            <PetAvatar photo={r.photo_url} species={r.species} />
            <div className="found-main">
              <div className="found-top">
                <div>
                  <div className="row">
                    <b className="big-name"><a href={`#/pets/${r.pet_id}`}>{r.pet_name}</a></b>
                    <Badge kind={r.status === 'NEW' ? 'bad' : 'ok'}>{t(`lostFound.status.${r.status}`)}</Badge>
                  </div>
                  <div className="muted small">{fmt.dateTime(r.reported_at)}</div>
                </div>
                {r.status === 'NEW' && <button className="btn primary mark-handled" onClick={() => markFoundHandled(r.id, user?.id ?? null)}><Icon name="check" /> {t('lostFound.markHandled')}</button>}
              </div>
              {r.message && <p className="found-msg" dir="auto">{r.message}</p>}
              {/* Each way to reach someone sits beside the person or place it is about. */}
              <dl className="found-who">
                <div>
                  <dt>{t('lostFound.owner')}</dt>
                  <dd>
                    {r.owner_name ? <a href={`#/owners/${r.owner_id ?? ''}`}><b>{r.owner_name}</b></a> : '—'} <OwnerCode code={r.owner_code} plain />
                    {r.owner_phone && <div className="muted small"><bdi>{r.owner_phone}</bdi></div>}
                  </dd>
                  {r.owner_phone && (
                    <dd className="act">
                      <a className="btn" href={telUrl(r.owner_phone)} aria-label={t('lostFound.callOwner')}><Icon name="phone" /> {t('common.call')}</a>
                      <WaButton phone={r.owner_whatsapp || r.owner_phone}
                        text={t('lostFound.waOwnerText', { owner: r.owner_name ?? '', pet: r.pet_name, clinic, map: r.lat != null && r.lng != null ? mapUrl(r.lat, r.lng) : '' })} />
                    </dd>
                  )}
                </div>
                {(r.finder_name || r.finder_phone) && (
                  <div>
                    <dt>{t('lostFound.finder')}</dt>
                    <dd>
                      {r.finder_name && <b><bdi>{r.finder_name}</bdi></b>}
                      {r.finder_phone && <div className="muted small"><bdi>{r.finder_phone}</bdi></div>}
                    </dd>
                    {r.finder_phone && <dd className="act"><a className="btn" href={telUrl(r.finder_phone)} aria-label={t('lostFound.callFinder')}><Icon name="phone" /> {t('common.call')}</a></dd>}
                  </div>
                )}
                <div>
                  <dt>{t('lostFound.location')}</dt>
                  <dd>
                    {r.lat != null && r.lng != null
                      ? <><bdi>{r.lat.toFixed(5)}, {r.lng.toFixed(5)}</bdi>{r.accuracy_m != null && <div className="muted small"><bdi>±{Math.round(r.accuracy_m)} m</bdi></div>}</>
                      : <span className="muted">{t('lostFound.noLocation')}</span>}
                  </dd>
                  {r.lat != null && r.lng != null && <dd className="act"><button className="btn open-map" onClick={() => platform.openExternal(mapUrl(r.lat!, r.lng!))}><Icon name="pin" /> {t('lostFound.openMap')}</button></dd>}
                </div>
              </dl>
              {r.status === 'HANDLED' && <div className="faint small"><Icon name="check" /> {t('lostFound.handledBy', { name: r.handled_by_name ?? '—', when: fmt.dateTime(r.handled_at) })}</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** /pets/:id/tag — the pet's collar tag: create it, print it (several sizes on one sheet), replace a lost one (Admin). */
export function PetTag() {
  const { id = '' } = useParams();
  const { t, isAdmin, locale } = useApp();
  const nav = useNavigate();
  const pet = useQuery(() => getPet(id), [id]);
  const s = useQuery(getSettings);
  const [confirm, setConfirm] = useState<'replace' | 'disable' | null>(null);
  if (!pet) return null;
  const base = publicBase();
  const url = pet.tag_token && base ? `${base}/t/${pet.tag_token}` : null;
  const clinic = locale === 'ar' ? s.name_ar : s.name_en;
  const Tag = ({ size }: { size: 'lg' | 'sm' | 'round' }) => (
    <div className={`collar-tag ${size}`}>
      <QrCode text={url!} size={size === 'lg' ? 144 : size === 'sm' ? 90 : 72} label={t('tag.title')} />
      <b>{pet.name}</b>
      {size !== 'round' && <span>{t('tag.scanMe')}</span>}
      {size === 'lg' && s.phone && <span className="ltr">{clinic}, {s.phone}</span>}
      {size === 'lg' && s.address && <span className="tag-address">{s.address}</span>}
    </div>
  );
  return (
    <div className="page">
      <div className="row no-print print-bar">
        <button className="btn" onClick={() => nav(-1)}>{t('app.back')}</button>
        <span className="spacer" />
        {url && isAdmin && <button className="btn ghost" onClick={() => setConfirm('replace')}>{t('tag.replace')}</button>}
        {url && isAdmin && <button className="btn ghost" onClick={() => setConfirm('disable')}>{t('tag.disable')}</button>}
        {url && <button className="btn" onClick={() => platform.openExternal(url)}><Icon name="eye" /> {t('tag.preview')}</button>}
        {url && <button className="btn primary" onClick={() => platform.print()}><Icon name="print" /> {t('common.print')}</button>}
        {url && <SavePdfButton owner={pet.owner_name} pet={pet.name} doc={t('tag.title')} />}
      </div>
      {!base ? (
        <p className="note">{t('portal.needsServer')}</p>
      ) : pet.status !== 'ACTIVE' ? (
        <p className="note">{t('tag.inactive')}</p>
      ) : !url ? (
        <div className="section">
          <p className="muted" style={{ maxWidth: '60ch' }}>{t('tag.intro', { pet: pet.name })}</p>
          <button className="btn primary create-tag" onClick={() => createPetTag(pet.id)}><Icon name="qr" /> {t('tag.create')}</button>
        </div>
      ) : (
        <>
          <p className="muted no-print" style={{ maxWidth: '70ch' }}>{t('tag.howTo')}</p>
          <p className="no-print"><a className="tag-link" href={url} onClick={(e) => { e.preventDefault(); platform.openExternal(url); }}>{t('tag.openHere')}</a></p>
          <div className="sheet-wrap">
            <div className="sheet a5 tag-sheet">
              <div className="tags">
                <Tag size="lg" /><Tag size="lg" />
                <Tag size="sm" /><Tag size="sm" /><Tag size="sm" />
                <Tag size="round" /><Tag size="round" /><Tag size="round" />
              </div>
            </div>
          </div>
        </>
      )}
      {confirm && (
        <Confirm
          title={t(confirm === 'replace' ? 'tag.replace' : 'tag.disable')}
          body={t(confirm === 'replace' ? 'tag.replaceBody' : 'tag.disableBody')}
          danger
          onClose={() => setConfirm(null)}
          onConfirm={() => (confirm === 'replace' ? replacePetTag(pet.id) : disablePetTag(pet.id))}
        />
      )}
    </div>
  );
}
