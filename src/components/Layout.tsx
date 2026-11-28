import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useQuery, type Theme } from '../lib/app';
import { getSettings, getUser } from '../db/repo';
import { Icon } from './ui';
import { UpdateBanner } from './Updates';
import { SyncBadge } from './SyncBadge';
import { signOutSync } from '../sync/engine';
import { dropPushSubscription } from '../sync/notify';
import { NotificationAnnouncer, NotificationBell } from './Notifications';
import { ChangePasswordDialog } from './Account';
import { InstallPrompt } from './InstallPrompt';
import { useChat } from '../chat/store';
import { CallPanel, ChatAnnouncer } from './ChatAlerts';
import { PersonAvatar, ProfileCard, useStatus } from './Person';

export function Layout() {
  const { t, user, setUser, isAdmin, canVisit, locale, setLocale, theme, setTheme } = useApp();
  const settings = useQuery(getSettings);
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [pwDialog, setPwDialog] = useState(false);
  const [myCard, setMyCard] = useState(false);
  const chat = useChat();
  const me = useQuery(() => (user ? getUser(user.id) : undefined), [user?.id]);
  const myStatus = useStatus(me);
  // Each screen starts at the top and slides in (see .route-enter in styles.css).
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  // Chat: in the bottom bar on phones too, with its unread count. People: from the sidebar, or the chat's header.
  const items: { to: string; icon: string; label: string; end?: boolean; count?: number; desktopOnly?: boolean }[] = [
    { to: '/', icon: 'home', label: t('nav.dashboard'), end: true },
    { to: '/chat', icon: 'chat', label: t('nav.chat'), count: chat.unread },
    { to: '/owners', icon: 'users', label: t('nav.owners') },
    { to: '/appointments', icon: 'calendar', label: t('nav.appointments') },
    { to: '/invoices', icon: 'receipt', label: t('nav.invoices') },
    { to: '/people', icon: 'idcard', label: t('nav.people'), desktopOnly: true },
    ...(isAdmin ? [{ to: '/settings', icon: 'settings', label: t('nav.settings') }] : []),
  ];
  const count = (n?: number) => (n ? <span className="nav-count" aria-label={`(${n})`}>{n > 99 ? '99+' : n}</span> : null);
  const clinicName = locale === 'ar' ? settings.name_ar : settings.name_en;
  const nextTheme: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
  return (
    <>
      {__WEB_DEMO__ && <div className="demo-banner no-print">{t('app.demoBanner')}</div>}
      <UpdateBanner />
      <div className="shell">
        <aside className="side no-print">
          {settings.logo_url ? (
            <div className="brand with-logo">
              <span className="logo-plate"><img src={settings.logo_url} alt={clinicName} /></span>
              <span>{locale === 'ar' ? `${settings.name_ar} · ` : ''}{t('app.name')}</span>
            </div>
          ) : (
            <div className="brand">
              <div className="mark">{clinicName.slice(0, 1)}</div>
              <div>
                <b>{clinicName}</b>
                <span>{t('app.name')}</span>
              </div>
            </div>
          )}
          <nav className="nav">
            {items.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.end}>
                <Icon name={i.icon} /> {i.label}
                {count(i.count)}
              </NavLink>
            ))}
          </nav>
          {canVisit && (
            <button className="btn primary" style={{ marginTop: 14 }} onClick={() => nav('/visits/new')}>
              <Icon name="plus" /> {t('nav.newVisit')}
            </button>
          )}
          <div className="side-foot">
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <SyncBadge />
              <NotificationBell />
            </div>
            <button type="button" className="who" onClick={() => setMyCard(true)} title={t('people.myCard')}>
              <PersonAvatar user={me ?? user} size="sm" status={myStatus} />
              <span>
                <b>{user?.name}</b>
                <span className="muted">{myStatus ? t(`status.${myStatus}`) : me?.job_title || t(`roles.${user?.role}`)}</span>
              </span>
            </button>
            <button className="linkbtn" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>{t('app.language')}</button>
            <button className="linkbtn" onClick={() => setTheme(nextTheme[theme])}>
              {t('app.theme')}: {t(`app.theme${theme[0].toUpperCase()}${theme.slice(1)}`)}
            </button>
            <button className="linkbtn" onClick={() => setPwDialog(true)}>{t('password.change')}</button>
            <button className="linkbtn" onClick={async () => { await dropPushSubscription(); signOutSync(); setUser(null); nav('/'); }}>{t('app.logout')}</button>
          </div>
        </aside>
        <NotificationAnnouncer />
        <ChatAnnouncer />
        <CallPanel />
        {pwDialog && <ChangePasswordDialog onClose={() => setPwDialog(false)} />}
        {myCard && user && <ProfileCard userId={user.id} onClose={() => setMyCard(false)} />}
        <div className="mobile-bell"><NotificationBell floating /></div>
        <main className="main">
          <InstallPrompt />
          <div key={pathname} className="route-enter">
            <Outlet />
          </div>
        </main>
      </div>
      <nav className="bottom-nav no-print">
        {items.filter((i) => !i.desktopOnly).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end}>
            <Icon name={i.icon} />
            {i.label}
            {count(i.count)}
          </NavLink>
        ))}
      </nav>
    </>
  );
}

export function PageHead({ title, sub, crumb, children }: { title: string; sub?: string; crumb?: { to: string; label: string }; children?: React.ReactNode }) {
  const { locale } = useApp();
  return (
    <div className="pagehead">
      <div>
        {crumb && <NavLink className="crumb" to={crumb.to}>{locale === 'ar' ? '→' : '←'} {crumb.label}</NavLink>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}
