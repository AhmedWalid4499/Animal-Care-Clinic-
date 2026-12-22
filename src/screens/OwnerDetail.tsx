import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getOwner, getSettings, ownerBalance, ownerInvoices, ownerPets, setOwnerStatus } from '../db/repo';
import { ageParts } from '../lib/dates';
import { telUrl } from '../lib/whatsapp';
import { Badge, Confirm, Facts, Icon, Menu, Meta, OwnerCode, PetAvatar, Section, StatusBadge, WaButton, rowProps } from '../components/ui';
import { PageHead } from '../components/Layout';
import { OwnerPageSection } from '../components/OwnerPage';
import { RxArchive } from '../components/RxArchive';

export function OwnerDetail() {
  const { id = '' } = useParams();
  const { t, fmt, isAdmin, locale } = useApp();
  const nav = useNavigate();
  const owner = useQuery(() => getOwner(id), [id]);
  const pets = useQuery(() => ownerPets(id), [id]);
  const invoices = useQuery(() => ownerInvoices(id), [id]);
  const balance = useQuery(() => ownerBalance(id), [id]);
  const settings = useQuery(getSettings);
  const [confirm, setConfirm] = useState(false);
  if (!owner) return <div className="page">{t('common.notFound')}</div>;
  const open = invoices.filter((i) => i.status === 'UNPAID' || i.status === 'PARTIAL');
  const clinic = locale === 'ar' ? settings.name_ar : settings.name_en;

  const active = owner.status === 'ACTIVE';

  return (
    <div className="page">
      <PageHead
        title={owner.full_name}
        crumb={{ to: '/owners', label: t('nav.ownersPets') }}
        badge={<>
          <OwnerCode code={owner.code} plain />
          {balance > 0 && <Badge kind="bad">{t('owners.owes', { amount: fmt.money(balance) })}</Badge>}
          {!active && <Badge>{t('owners.archived')}</Badge>}
        </>}
      >
        <button className="btn" onClick={() => nav(`/owners/${id}/edit`)}><Icon name="edit" /> {t('common.edit')}</button>
        <button className="btn primary" onClick={() => nav(`/owners/${id}/pets/new`)}><Icon name="plus" /> {t('ownerDetail.addPet')}</button>
        {isAdmin && (
          <Menu iconOnly icon="more" label={t('common.more')} items={[{ label: active ? t('owners.archive') : t('owners.unarchive'), icon: 'archive', danger: active, onClick: () => setConfirm(true) }]} />
        )}
      </PageHead>

      <div className="with-aside">
        <div className="stack">
          <Section title={t('owners.pets')} icon="paw" count={pets.length}>
            <ul className="list pets">
              {pets.length === 0 && <li className="empty">{t('ownerDetail.noPets')}</li>}
              {pets.map((p) => {
                const age = p.date_of_birth ? ageParts(p.date_of_birth) : null;
                return (
                  <li key={p.id} className={`link ${p.status !== 'ACTIVE' ? 'greyed' : ''}`} {...rowProps(() => nav(`/pets/${p.id}`))}>
                    <PetAvatar photo={p.photo_url} species={p.species} />
                    <div className="main-col">
                      <b><bdi>{p.name}</bdi></b>
                      <div className="sub"><Meta items={[t(`species.${p.species}`), p.breed, t(`sex.${p.sex}`)]} /></div>
                    </div>
                    <div className="end-col">
                      {p.status !== 'ACTIVE' ? <StatusBadge ns="petStatus" value={p.status} /> : age && <span className="muted small">{t('pets.ageValue', { y: age.years, m: age.months })}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section
            title={t('ownerDetail.openInvoices')}
            icon="receipt"
            count={open.length}
            actions={<button className="btn sm" onClick={() => nav(`/invoices/new?owner=${id}`)}><Icon name="plus" /> {t('ownerDetail.newInvoice')}</button>}
          >
            <ul className="list">
              {open.length === 0 && <li className="empty">{t('ownerDetail.noOpenInvoices')}</li>}
              {open.map((i) => (
                <li key={i.id} className="link" {...rowProps(() => nav(`/invoices/${i.id}`))}>
                  <div className="main-col">
                    <b><bdi>{i.number}</bdi></b>
                    <div className="sub"><Meta items={[fmt.date(i.issued_at), i.pet_name]} /></div>
                  </div>
                  <StatusBadge ns="invoiceStatus" value={i.status} />
                  <b className="num">{fmt.money(i.total - i.paid)}</b>
                </li>
              ))}
              {invoices.length > open.length && (
                <li className="more"><a href={`#/invoices?q=${encodeURIComponent(owner.full_name)}`}>{t('ownerDetail.allInvoices')} ({invoices.length})</a></li>
              )}
            </ul>
          </Section>

          <Section title={t('rxArchive.title')} icon="pill" className="rx-archive-section">
            <p className="muted small">{t('rxArchive.hint')}</p>
            <RxArchive ownerId={id} />
          </Section>
        </div>

        <aside className="stack">
          <Section title={t('owners.contact')} icon="phone">
            <div className="row fill">
              <a className="btn" href={telUrl(owner.phone)}><Icon name="phone" /> {t('common.call')}</a>
              <WaButton phone={owner.whatsapp || owner.phone} text={t('wa.general', { owner: owner.full_name, clinic })} />
            </div>
            <Facts className="one" items={[
              [t('owners.code'), <OwnerCode code={owner.code} plain />],
              [t('owners.phone'), <bdi>{owner.phone}</bdi>],
              !!owner.whatsapp && owner.whatsapp !== owner.phone && [t('owners.whatsapp'), <bdi>{owner.whatsapp}</bdi>],
              [t('owners.address'), owner.address],
              !!owner.email && [t('owners.email'), <bdi>{owner.email}</bdi>],
              !!owner.national_id && [t('owners.nationalId'), <bdi>{owner.national_id}</bdi>],
              [t('common.notes'), owner.notes],
            ]} />
          </Section>
          <OwnerPageSection owner={owner} />
        </aside>
      </div>

      {confirm && (
        <Confirm
          title={owner.status === 'ACTIVE' ? t('owners.archive') : t('owners.unarchive')}
          body={owner.full_name}
          danger={owner.status === 'ACTIVE'}
          onClose={() => setConfirm(false)}
          onConfirm={() => setOwnerStatus(id, owner.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE')}
        />
      )}
    </div>
  );
}
