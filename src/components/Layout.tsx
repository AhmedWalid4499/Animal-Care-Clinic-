import { useEffect, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getSettings, waitingQueue } from '../db/repo';
import { Icon } from './ui';
import { UpdateBanner } from './Updates';
import { SyncBadge } from './SyncBadge';
import { NotificationAnnouncer } from './Notifications';
import { InstallPrompt } from './InstallPrompt';
import { Topbar } from './Topbar';

export function Layout() {
  const { t, isAdmin, canVisit, locale } = useApp();
  const settings = useQuery(getSettings);
  const waiting = useQuery(() => (canVisit ? waitingQueue().filter((r) => r.stage === 'WAITING').length : 0), [canVisit]);
  const { pathname } = useLocation();
  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  // The day first, then the records, then the money. Settings sits apart at the foot.
  const items = [
    { to: '/', icon: 'home', label: t('nav.dashboard'), short: t('nav.dashboard'), end: true, count: waiting },
    { to: '/appointments', icon: 'calendar', label: t('nav.appointments'), short: t('nav.calendar') },
    { to: '/owners', icon: 'users', label: t('nav.ownersPets'), short: t('nav.owners') },
    { to: '/invoices', icon: 'receipt', label: t('nav.invoices'), short: t('nav.invoices') },
  ];
  const admin = { to: '/settings', icon: 'settings', label: t('nav.settings'), short: t('nav.settings') };
  const clinicName = locale === 'ar' ? settings.name_ar : settings.name_en;
  const link = (i: { to: string; icon: string; label: string; end?: boolean; count?: number }) => (
    // Pets and visits live under owners, so that item stays lit while one is open.
    <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive || (i.to === '/owners' && /^\/(pets|visits)\//.test(pathname)) ? 'active' : '')}>
      <Icon name={i.icon} /> <span>{i.label}</span>
      {!!i.count && <span className="count" title={t('queue.title')}>{i.count}</span>}
    </NavLink>
  );
  return (
    <>
      {__WEB_DEMO__ && <div className="demo-banner no-print">{t('app.demoBanner')}</div>}
      <UpdateBanner />
      <div className="shell">
        <aside className="side no-print">
          {settings.logo_url ? (
            <div className="brand with-logo"><span className="logo-plate"><img src={settings.logo_url} alt={clinicName} /></span></div>
          ) : (
            <div className="brand">
              <div className="mark">{clinicName.slice(0, 1)}</div>
              <b>{clinicName}</b>
            </div>
          )}
          <nav className="nav" aria-label={t('nav.main')}>{items.map(link)}</nav>
          <div className="side-foot">
            <SyncBadge />
            {isAdmin && <nav className="nav" aria-label={t('nav.settings')}>{link(admin)}</nav>}
          </div>
        </aside>
        <NotificationAnnouncer />
        <div className="frame">
          <Topbar />
          <main className="main">
            <InstallPrompt />
            <div key={pathname} className="route-enter">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <nav className="bottom-nav no-print" aria-label={t('nav.main')}>
        {[...items, ...(isAdmin ? [admin] : [])].map((i) => link({ ...i, label: i.short }))}
      </nav>
    </>
  );
}

export function PageHead({ title, sub, crumb, children, lead, badge }: { title: ReactNode; sub?: ReactNode; crumb?: { to: string; label: string }; children?: ReactNode; lead?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="pagehead">
      {lead}
      <div className="titles">
        {crumb && <NavLink className="crumb" to={crumb.to}><Icon name="prev" /> <bdi>{crumb.label}</bdi></NavLink>}
        <div className="row"><h1><bdi>{title}</bdi></h1>{badge}</div>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {children && <div className="row actions">{children}</div>}
    </div>
  );
}
