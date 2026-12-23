import { useEffect, useRef, useState } from 'react';
import { get } from '../db/core';
import { useApp, useQuery } from '../lib/app';
import { auditLogin, getSettings, login } from '../db/repo';
import { DEFAULT_LOGINS } from '../db/seed';
import { Icon } from '../components/ui';
import { platform } from '../lib/platform';
import { checkServer, normaliseUrl, onlineLogin, rememberedUser, resumeSync, serverFixed, serverUrl, setServerUrl, takeRevokedNotice } from '../sync/engine';

const LAST_EMAIL = 'login:lastEmail';
const ANIMALS = ['DOG', 'CAT', 'RABBIT', 'BIRD', 'REPTILE'] as const;

function readLastEmail() {
  try {
    return localStorage.getItem(LAST_EMAIL) ?? '';
  } catch {
    return '';
  }
}

/** Morning until noon, afternoon until 17:00, evening after that (clinic PC local time). */
function greetingKey(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? 'login.morning' : h < 17 ? 'login.afternoon' : 'login.evening';
}

function getSettingsRowExists() {
  return !!get('SELECT 1 FROM users LIMIT 1');
}

export function Login({ firstRun }: { firstRun: boolean }) {
  const { t, setUser, locale, setLocale } = useApp();
  const settings = useQuery(getSettings);
  const [email, setEmail] = useState(readLastEmail);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState(false);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(() => (takeRevokedNotice() ? t('sync.revoked') : null));
  const [server, setServer] = useState<string | null>(serverUrl);
  const [editServer, setEditServer] = useState(false);
  const [serverInput, setServerInput] = useState('');
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const name = locale === 'ar' ? settings.name_ar : settings.name_en;

  // Linked laptops stay signed in until Sign out, so the app in the tray keeps syncing and notifying after a restart.
  useEffect(() => {
    const u = rememberedUser();
    if (u) {
      setUser(u);
      resumeSync(u.id);
    }
  }, [setUser]);

  const remember = (mail: string) => {
    try {
      localStorage.setItem(LAST_EMAIL, mail);
    } catch {
      /* private window */
    }
  };
  const fail = (msg: string | null) => {
    setBusy(false);
    setError(msg === null);
    setMessage(msg);
    setShake((n) => n + 1);
    setPassword('');
    pwRef.current?.focus();
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    // Checking the password takes a moment; let the "Signing in…" state paint first.
    setTimeout(async () => {
      try {
        // Linked to a clinic server: sign in there (and sync); without a connection, sign in on this device.
        if (serverUrl()) {
          const u = await onlineLogin(email, password);
          if (u !== 'unreachable') {
            auditLogin(u.id);
            remember(u.email);
            setUser(u);
            return;
          }
        }
        const u = login(email, password);
        if (u) {
          remember(u.email);
          setUser(u);
          resumeSync(u.id, serverUrl() ? password : undefined);
          return;
        }
        fail(serverUrl() && !getSettingsRowExists() ? t('login.firstSignInOnline') : null);
      } catch (err) {
        const m = (err as Error).message;
        const status = (err as { status?: number }).status;
        fail(m === 'NOT_SET_UP' ? t('login.notSetUp') : status === 401 ? null : status === 429 ? t('login.tooMany') : m);
      }
    }, 30);
  };
  // Why Connect failed, in words the person can act on (14 Nov 2026: a Windows 7 PC only said "can't reach").
  const whyUnreachable = async (url: string): Promise<string> => {
    const p = await platform.probe(url).catch(() => null);
    if (!p) return t('login.serverUnreachable');
    const code = p.code ?? '';
    if (/CERT_NOT_YET_VALID|CERT_HAS_EXPIRED/.test(code)) {
      return t('login.serverClock', { date: new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { dateStyle: 'long', timeStyle: 'short' }).format(new Date()) });
    }
    if (/ENOTFOUND|EAI_AGAIN|BAD_URL/.test(code)) return t('login.serverNotFound');
    if (/ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH/.test(code)) return t('login.serverNoAnswer');
    if (/SELF_SIGNED|UNABLE_TO_GET_ISSUER|UNABLE_TO_VERIFY|CERT_/.test(code)) return t('login.serverCertBlocked', { code });
    if (p.status && !p.ok) return t('login.serverNotClinic', { status: p.status });
    if (p.ok) return t('login.serverWindowsBlocked');
    return `${t('login.serverUnreachable')} (${code || '?'})`;
  };
  const connectServer = async () => {
    const url = normaliseUrl(serverInput);
    setServerMsg('…');
    if (await checkServer(url)) {
      setServerUrl(url);
      setServer(url);
      setEditServer(false);
      setServerMsg(t('login.serverSaved'));
    } else setServerMsg(await whyUnreachable(url));
  };
  const capsCheck = (e: React.KeyboardEvent) => setCaps(e.getModifierState?.('CapsLock') ?? false);

  return (
    <div className="login">
      <div className="login-animals" aria-hidden="true">{ANIMALS.map((a) => <Icon key={a} name={a} />)}</div>
      <div className="login-card">
        <form onSubmit={submit} noValidate={false}>
          <div className="login-top">
            {settings.logo_url ? <span className="logo-plate"><img src={settings.logo_url} alt={name} /></span> : <b className="login-name">{name}</b>}
            <button type="button" className="btn sm" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>{t('app.language')}</button>
          </div>
          <div>
            <h1>{t(greetingKey())}</h1>
            <p className="muted">{t('login.subtitle')}</p>
          </div>

          <div key={shake} className={`fields ${shake ? 'shake' : ''}`}>
            <label className="field">
              <span>{t('login.email')}</span>
              <input
                type="email"
                className="ltr"
                value={email}
                autoComplete="username"
                autoFocus={!email}
                onChange={(e) => { setEmail(e.target.value); setError(false); }}
                required
              />
            </label>
            <label className="field">
              <span>{t('login.password')}</span>
              <span className="has-eye">
              <input
                ref={pwRef}
                type={show ? 'text' : 'password'}
                className="ltr"
                value={password}
                autoComplete="current-password"
                autoFocus={!!email}
                onChange={(e) => { setPassword(e.target.value); setError(false); }}
                onKeyUp={capsCheck}
                onKeyDown={capsCheck}
                onBlur={() => setCaps(false)}
                required
              />
              <button type="button" className="eye" onClick={() => setShow((s) => !s)} aria-label={show ? t('login.hidePassword') : t('login.showPassword')} aria-pressed={show}>
                <Icon name={show ? 'eyeOff' : 'eye'} />
              </button>
              </span>
            </label>
            <div className="login-msg" aria-live="polite">
              {message ? <span className="err">{message}</span> : error ? <span className="err">{t('login.error')}</span> : caps ? <span className="warn">{t('login.capsLock')}</span> : null}
            </div>
          </div>

          <button className={`btn primary signin ${busy ? 'busy' : ''}`} disabled={busy}>
            {busy ? <><span className="spinner" aria-hidden="true" /> {t('login.signingIn')}</> : t('login.submit')}
          </button>

          {!serverFixed() && (
            <div className="server-line">
              {editServer ? (
                <div className="server-edit">
                  <input
                    type="url"
                    className="ltr"
                    value={serverInput}
                    placeholder={t('login.serverPlaceholder')}
                    aria-label={t('login.server')}
                    onChange={(e) => setServerInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void connectServer(); } }}
                    autoFocus
                  />
                  <button type="button" className="btn sm primary" onClick={() => void connectServer()} disabled={!serverInput.trim()}>{t('login.connect')}</button>
                  <button type="button" className="btn sm ghost" onClick={() => { setEditServer(false); setServerMsg(null); }}>{t('common.cancel')}</button>
                </div>
              ) : server ? (
                <span>
                  {t('login.server')}: <b className="ltr">{new URL(server).host}</b>{' '}
                  <button type="button" className="linkbtn" onClick={() => { setServerInput(server); setEditServer(true); }}>{t('login.changeServer')}</button>
                </span>
              ) : (
                <button type="button" className="linkbtn" onClick={() => setEditServer(true)}>{t('login.connectServer')}</button>
              )}
              {serverMsg && <div className="small muted">{serverMsg}</div>}
            </div>
          )}

          {firstRun && !server && (
            <div className="creds">
              {t('login.firstRun')}
              <div className="role-chips">
                {DEFAULT_LOGINS.map((l) => (
                  <button
                    key={l.email}
                    type="button"
                    className="chip-btn"
                    onClick={() => { setEmail(l.email); setPassword(l.password); setError(false); }}
                  >
                    <b>{t(`roles.${l.role}`)}</b>
                    <span className="ltr">{l.email}</span>
                    <span className="ltr">{l.password}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>
      </div>
      <small className="login-foot">{[name, settings.address, settings.phone].filter(Boolean).map((x) => <bdi key={x}>{x}</bdi>)}</small>
    </div>
  );
}
