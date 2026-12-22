// App-wide context: language (AR default, RTL), signed-in user, theme, toasts, and a hook that
// re-runs queries whenever the database changes.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import ar from '../i18n/ar.json';
import en from '../i18n/en.json';
import { get, getVersion, setActor, subscribe } from '../db/core';
import type { Locale, User } from '../db/types';

const messages = { ar, en } as const;
type Dict = Record<string, unknown>;

function lookup(dict: Dict, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split('.')) {
    if (cur && typeof cur === 'object') cur = (cur as Dict)[part];
    else return undefined;
  }
  return typeof cur === 'string' ? cur : undefined;
}

export type T = (key: string, vars?: Record<string, string | number>) => string;
export type Theme = 'system' | 'light' | 'dark';

interface Ctx {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: T;
  user: User | null;
  setUser: (u: User | null) => void;
  /** Admin: users, settings, archive, void. */
  isAdmin: boolean;
  /** Admin or Doctor: record and edit visits. */
  canVisit: boolean;
  /** Everyone, Assistants included: record a pre-diagnosis and send the patient to the vet's queue. */
  canIntake: boolean;
  theme: Theme;
  setTheme: (t: Theme) => void;
  toast: (msg: string) => void;
  fmt: Formatters;
}

const AppCtx = createContext<Ctx | null>(null);

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

export interface Formatters {
  date: (v: string | null | undefined) => string;
  dateTime: (v: string | null | undefined) => string;
  time: (v: string) => string;
  weekday: (v: string) => string;
  /** Full weekday and date, for page titles. */
  longDay: (v: string) => string;
  month: (v: string) => string;
  /** One-letter weekday for the small calendar. */
  dayLetter: (v: string) => string;
  money: (piastres: number) => string;
  num: (n: number, digits?: number) => string;
}

function makeFormatters(locale: Locale): Formatters {
  const tag = locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  const d = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric' });
  const tm = new Intl.DateTimeFormat(tag, { hour: 'numeric', minute: '2-digit' });
  const wd = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' });
  const ld = new Intl.DateTimeFormat(tag, { weekday: 'long', day: 'numeric', month: 'long' });
  const mo = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric' });
  const dl = new Intl.DateTimeFormat(tag, { weekday: 'narrow' });
  const comma = locale === 'ar' ? '، ' : ', ';
  const money = new Intl.NumberFormat(tag, { style: 'currency', currency: 'EGP', minimumFractionDigits: 2 });
  const toDate = (v: string) => (v.length === 10 ? new Date(`${v}T00:00:00`) : new Date(v));
  return {
    date: (v) => (v ? d.format(toDate(v)) : '—'),
    dateTime: (v) => (v ? `${d.format(toDate(v))}${comma}${tm.format(toDate(v))}` : '—'),
    time: (v) => tm.format(new Date(v)),
    weekday: (v) => wd.format(toDate(v)),
    longDay: (v) => ld.format(toDate(v)),
    month: (v) => mo.format(toDate(v)),
    dayLetter: (v) => dl.format(toDate(v)),
    money: (p) => money.format((p || 0) / 100),
    num: (n, digits = 1) => new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(n),
  };
}

export function AppProvider({ children, defaultLocale }: { children: ReactNode; defaultLocale: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => (safeGet('locale') as Locale) || defaultLocale);
  const [user, setUserState] = useState<User | null>(null);
  const [theme, setThemeState] = useState<Theme>(() => (safeGet('theme') as Theme) || 'system');
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([]);
  // The signed-in person's row can change under them: the Admin makes them an Admin (or a Doctor…), renames or
  // deactivates them, on this or another computer. Their screens follow at once, without signing out.
  const dbVersion = useSyncExternalStore(subscribe, getVersion);
  const [roleNote, setRoleNote] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    let fresh: User | undefined;
    try {
      fresh = get<User>('SELECT * FROM users WHERE id = ?', [user.id]);
    } catch {
      return; // database not open yet
    }
    if (!fresh) return;
    if (!Number(fresh.is_active)) {
      setActor(null);
      setUserState(null);
      return;
    }
    if (fresh.role !== user.role || fresh.name !== user.name || (fresh.roles ?? null) !== (user.roles ?? null)) {
      if (fresh.role !== user.role || (fresh.roles ?? null) !== (user.roles ?? null)) setRoleNote(fresh.roles ?? fresh.role);
      setUserState({ ...user, role: fresh.role, roles: fresh.roles ?? null, name: fresh.name });
    }
  }, [dbVersion, user]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  }, [locale]);
  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const t = useCallback<T>(
    (key, vars) => {
      let s = lookup(messages[locale] as Dict, key) ?? lookup(messages.en as Dict, key) ?? key;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
      return s;
    },
    [locale],
  );

  useEffect(() => {
    if (!roleNote) return;
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, msg: t('settings.roleChangedYou', { role: roleNote.split(',').map((r) => t(`roles.${r}`)).join(', ') }) }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 4000);
    setRoleNote(null);
  }, [roleNote, t]);

  const value = useMemo<Ctx>(
    () => ({
      locale,
      setLocale: (l) => {
        setLocaleState(l);
        safeSet('locale', l);
      },
      t,
      user,
      setUser: (u) => {
        setActor(u?.id ?? null);
        setUserState(u);
        if (u && !safeGet('locale')) setLocaleState(u.locale);
      },
      isAdmin: user?.role === 'ADMIN',
      canVisit: user?.role === 'ADMIN' || user?.role === 'DOCTOR',
      canIntake: user?.role === 'ADMIN' || user?.role === 'DOCTOR' || user?.role === 'ASSISTANT',
      theme,
      setTheme: (th) => {
        setThemeState(th);
        safeSet('theme', th);
      },
      toast: (msg) => {
        const id = Date.now() + Math.random();
        setToasts((x) => [...x.filter((y) => y.msg !== msg), { id, msg }]); // the same message twice is one toast
        setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 2600);
      },
      fmt: makeFormatters(locale),
    }),
    [locale, t, user, theme],
  );

  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((x) => (
          <div key={x.id} className="toast">{x.msg}</div>
        ))}
      </div>
    </AppCtx.Provider>
  );
}

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider missing');
  return c;
}

/** Run a synchronous query and re-run it after every database write. */
export function useQuery<R>(fn: () => R, deps: unknown[] = []): R {
  const v = useSyncExternalStore(subscribe, getVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(fn, [v, ...deps]);
}
