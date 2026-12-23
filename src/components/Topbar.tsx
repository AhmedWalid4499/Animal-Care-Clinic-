// The bar above every screen: find a patient, start something new, notifications, and your account.
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useApp, useQuery, type Theme } from '../lib/app';
import { getUser, quickSearch, type SearchHit } from '../db/repo';
import { userRoles } from '../db/types';
import { signOutSync } from '../sync/engine';
import { dropPushSubscription } from '../sync/notify';
import { ChangePasswordDialog } from './Account';
import { useInstall } from './InstallPrompt';
import { NotificationBell } from './Notifications';
import { PersonAvatar, ProfileCard, useStatus } from './Person';
import { Icon, Menu, Meta, PetAvatar, useDismiss } from './ui';

export function Topbar() {
  const { t, canVisit, canIntake } = useApp();
  const nav = useNavigate();
  return (
    <div className="topbar no-print">
      <GlobalSearch />
      <Menu
        label={t('nav.new')}
        icon="plus"
        className="new-menu"
        items={[
          canVisit && { label: t('visits.new'), icon: 'stethoscope', onClick: () => nav('/visits/new') },
          canIntake && { label: t('intake.new'), icon: 'clipboard', onClick: () => nav('/intake/new') },
          { label: t('appointments.new'), icon: 'calendar', onClick: () => nav('/appointments?new=1') },
          { label: t('owners.new'), icon: 'userPlus', onClick: () => nav('/owners/new') },
          { label: t('invoices.new'), icon: 'receipt', onClick: () => nav('/invoices/new') },
          { label: t('blankReport.button'), icon: 'print', onClick: () => nav('/reports/blank') },
        ]}
      />
      <NotificationBell />
      <AccountMenu />
    </div>
  );
}

/** Owner name, phone or pet name, from any screen. "/" or Ctrl/Cmd+K jumps here; arrows and Enter pick a result. */
function GlobalSearch() {
  const { t } = useApp();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const hits = useQuery(() => quickSearch(q), [q]);
  const typed = q.trim().length;
  const shown = open && typed > 0;
  useDismiss(box, open, () => setOpen(false));

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay')) return; // a dialog is open
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable=true]');
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  // On the dashboard of a computer you can type a name straight away; on a phone that would pop up the keyboard.
  // Moving to another screen ends the search.
  useEffect(() => {
    setQ('');
    setOpen(false);
    if (pathname === '/' && window.matchMedia('(min-width: 901px)').matches) input.current?.focus();
  }, [pathname]);

  const go = (h: SearchHit) => {
    setQ('');
    setOpen(false);
    input.current?.blur();
    nav(h.kind === 'pet' ? `/pets/${h.id}` : `/owners/${h.id}`);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (hits.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === 'Enter' && hits[at]) go(hits[at]);
  };
  const group = (kind: SearchHit['kind']) => hits.map((h, i) => ({ h, i })).filter((x) => x.h.kind === kind);

  return (
    <div className="omni" ref={box}>
      <Icon name="search" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded={shown}
        aria-controls="omni-results"
        aria-activedescendant={shown && hits[at] ? `omni-${at}` : undefined}
        aria-label={t('dashboard.search')}
        placeholder={t('dashboard.search')}
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
        onKeyDown={onKey}
      />
      <kbd className="hide-sm" aria-hidden="true">/</kbd>
      {shown && (
        <div className="popover omni-results" id="omni-results" role="listbox" aria-label={t('common.search')}>
          {typed < 2 && <p className="empty">{t('dashboard.searchHint')}</p>}
          {typed >= 2 && hits.length === 0 && (
            <div className="empty">
              <p>{t('common.noResults')}</p>
              <button type="button" className="btn sm" onClick={() => { setQ(''); setOpen(false); nav('/owners/new'); }}><Icon name="userPlus" /> {t('owners.new')}</button>
            </div>
          )}
          {(['pet', 'owner'] as const).map((kind) => {
            const list = group(kind);
            return list.length > 0 && (
              <div key={kind} role="group" aria-label={t(kind === 'pet' ? 'search.pets' : 'search.owners')}>
                <h3>{t(kind === 'pet' ? 'search.pets' : 'search.owners')}</h3>
                {list.map(({ h, i }) => (
                  <button key={h.id} id={`omni-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} className={`hit ${i === at ? 'at' : ''} ${h.status !== 'ACTIVE' ? 'greyed' : ''}`} onMouseMove={() => setAt(i)} onClick={() => go(h)}>
                    {h.kind === 'pet' ? <PetAvatar species={h.species!} size="sm" /> : <span className="avatar sm"><Icon name="users" /></span>}
                    <span className="main-col">
                      <b><bdi>{h.title}</bdi></b>
                      <span className="sub"><Meta items={h.meta} /></span>
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AccountMenu() {
  const { t, user, setUser, locale, setLocale, theme, setTheme } = useApp();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [pwDialog, setPwDialog] = useState(false);
  const [card, setCard] = useState(false);
  const inst = useInstall();
  const me = useQuery(() => (user ? getUser(user.id) : undefined), [user?.id]);
  const status = useStatus(me);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => setOpen(false));
  if (!user) return null;
  const roles = userRoles(user).map((r) => t(`roles.${r}`)).join(locale === 'ar' ? '، ' : ', ');
  const themes: [Theme, string, string][] = [['light', 'sun', 'app.themeLight'], ['dark', 'moon', 'app.themeDark'], ['system', 'monitor', 'app.themeSystem']];
  return (
    <div className="account menu-wrap" ref={ref}>
      <button type="button" className="account-btn" aria-label={`${t('nav.account')}: ${user.name}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <PersonAvatar user={me ?? user} size="sm" status={status} />
        <span className="who hide-sm">
          <b><bdi>{user.name}</bdi></b>
          <span>{roles}</span>
        </span>
        <Icon name="down" />
      </button>
      {open && (
        <div className="popover menu" role="dialog" aria-label={t('nav.account')}>
          <div className="menu-head">
            <b><bdi>{user.name}</bdi></b>
            <span className="ltr">{user.email}</span>
            <span className="roles">{roles}</span>
          </div>
          <button type="button" className="my-card" onClick={() => { setOpen(false); setCard(true); }}><Icon name="idcard" /> {t('people.myCard')}{status && <span className={`who-status st-${status}`}>{t(`status.${status}`)}</span>}</button>
          <div className="menu-theme" role="group" aria-label={t('app.theme')}>
            <span>{t('app.theme')}</span>
            <div className="seg">
              {themes.map(([k, icon, label]) => (
                <button key={k} type="button" className={theme === k ? 'on' : ''} aria-pressed={theme === k} title={t(label)} aria-label={t(label)} onClick={() => setTheme(k)}><Icon name={icon} /></button>
              ))}
            </div>
          </div>
          <button type="button" className="language" onClick={() => { setOpen(false); setLocale(locale === 'ar' ? 'en' : 'ar'); }}><Icon name="language" /> {t('app.language')}</button>
          <button type="button" onClick={() => { setOpen(false); setPwDialog(true); }}><Icon name="key" /> {t('password.change')}</button>
          {inst.canPrompt && !inst.running && <button type="button" onClick={() => { setOpen(false); void inst.install(); }}><Icon name="download" /> {t('install.button')}</button>}
          <button type="button" className="logout" onClick={async () => { await dropPushSubscription(); signOutSync(); setUser(null); nav('/'); }}><Icon name="logout" /> {t('app.logout')}</button>
        </div>
      )}
      {card && <ProfileCard userId={user.id} onClose={() => setCard(false)} />}
      {pwDialog && <ChangePasswordDialog onClose={() => setPwDialog(false)} />}
    </div>
  );
}
