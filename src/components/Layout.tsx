import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useApp, useQuery } from '../lib/app';
import { getSettings, newFoundCount, waitingQueue } from '../db/repo';
import { useChat } from '../chat/store';
import { useWebUpdate } from '../lib/webUpdate';
import { WardWatcher } from '../screens/Ward';
import { Icon, useDismiss } from './ui';
import { SideUpdateStatus, UpdateBanner, useUpdateState } from './Updates';
import { SyncBadge } from './SyncBadge';
import { NotificationAnnouncer, RefusedAnnouncer } from './Notifications';
import { InstallPrompt, LaunchHandler } from './InstallPrompt';
import { CallPanel, ChatAnnouncer } from './ChatAlerts';
import { Topbar } from './Topbar';

type Item = { to: string; icon: string; label: string; short?: string; end?: boolean; also?: RegExp; count?: number; countLabel?: string; dot?: boolean; phone?: boolean };

export function Layout() {
  const { t, isAdmin, canVisit, locale } = useApp();
  const settings = useQuery(getSettings);
  const waiting = useQuery(() => (canVisit ? waitingQueue().filter((r) => r.stage === 'WAITING').length : 0), [canVisit]);
  const found = useQuery(newFoundCount);
  const chat = useChat();
  const desktopReady = useUpdateState()?.status === 'ready';
  const webReady = useWebUpdate().status === 'ready';
  const { pathname } = useLocation();
  // Each screen starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  // Three groups, in the order the day needs them: the patients, the people you work with, then the clinic's books and
  // supplies. Help and Settings sit apart at the foot. `phone` items are on the bottom bar; the rest open from "More".
  const groups: { key: string; items: Item[] }[] = [
    {
      key: 'day',
      items: [
        { to: '/', icon: 'home', label: t('nav.dashboard'), end: true, count: waiting, countLabel: t('queue.title'), phone: true },
        { to: '/appointments', icon: 'calendar', label: t('nav.appointments'), short: t('nav.calendar'), also: /^\/reminders/, phone: true },
        // Pets, visits, requests and consent forms live under owners, so that item stays lit while one is open.
        { to: '/owners', icon: 'users', label: t('nav.ownersPets'), short: t('nav.owners'), also: /^\/(pets|visits|requests|consents)\//, phone: true },
        { to: '/ward', icon: 'bed', label: t('ward.title') },
        { to: '/lost-found', icon: 'paw', label: t('lostFound.title'), count: found, countLabel: t('lostFound.title') },
      ],
    },
    {
      key: 'team',
      items: [
        { to: '/chat', icon: 'chat', label: t('nav.chat'), count: chat.unread, countLabel: t('nav.chat'), phone: true },
        { to: '/people', icon: 'idcard', label: t('nav.people') },
      ],
    },
    {
      key: 'clinic',
      items: [
        // Invoices, Reports, Price list and Packages: the tabs on top of each move between them.
        { to: '/invoices', icon: 'receipt', label: t('nav.pricing'), also: /^\/(reports|prices|packages)(\/|$)/ },
        { to: '/stock', icon: 'box', label: t('nav.stock') },
        ...(canVisit ? [{ to: '/templates', icon: 'clipboard', label: t('settings.templates') }] : []),
      ],
    },
  ];
  const foot: Item[] = [
    { to: '/how-to', icon: 'help', label: t('nav.howto') },
    // Admins: the clinic's Settings. Everyone else: their own (app updates, language, password).
    { to: isAdmin ? '/settings' : '/account', icon: 'settings', label: t('nav.settings'), dot: desktopReady || webReady },
  ];
  const clinicName = locale === 'ar' ? settings.name_ar : settings.name_en;
  const lit = (i: Item, active: boolean) => (active || !!i.also?.test(pathname) ? 'active' : '');
  const link = (i: Item, short?: boolean) => (
    <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => lit(i, isActive)}>
      <Icon name={i.icon} /> <span>{(short && i.short) || i.label}</span>
      {i.dot && <span className="dot-badge" role="img" aria-label={t('updates.readyShort')} title={t('updates.readyShort')} />}
      {!!i.count && <span className="count nav-count" title={i.countLabel}>{i.count > 99 ? '99+' : i.count}</span>}
    </NavLink>
  );
  const all = groups.flatMap((g) => g.items);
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
          <nav className="nav" aria-label={t('nav.main')}>
            {groups.map((g) => (
              <div key={g.key} className="nav-set">
                <h2>{t(`nav.group.${g.key}`)}</h2>
                {g.items.map((i) => link(i))}
              </div>
            ))}
            <div className="nav-set last">{foot.map((i) => link(i))}</div>
          </nav>
          <div className="side-foot">
            <SyncBadge />
            <SideUpdateStatus />
          </div>
        </aside>
        <NotificationAnnouncer />
        <RefusedAnnouncer />
        <WardWatcher />
        <LaunchHandler />
        <ChatAnnouncer />
        <CallPanel />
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
        {all.filter((i) => i.phone).map((i) => link(i, true))}
        <MoreNav items={[...all.filter((i) => !i.phone), ...foot]} link={link} active={[...all.filter((i) => !i.phone), ...foot].some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`) || i.also?.test(pathname))} />
      </nav>
    </>
  );
}

/** Phones: the screens that don't fit on the bottom bar. */
function MoreNav({ items, link, active }: { items: Item[]; link: (i: Item) => ReactNode; active: boolean }) {
  const { t } = useApp();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => setOpen(false));
  useEffect(() => setOpen(false), [pathname]);
  const alert = items.some((i) => i.count || i.dot);
  return (
    <div className="more-nav" ref={ref}>
      <button type="button" className={active ? 'active' : ''} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="menu" /> <span>{t('common.more')}</span>
        {alert && <span className="dot-badge" aria-hidden="true" />}
      </button>
      {open && <div className="popover">{items.map((i) => link(i))}</div>}
    </div>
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
