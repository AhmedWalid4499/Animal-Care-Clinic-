import { useApp } from '../lib/app';
import { Icon, Section } from './ui';
import { clinicName, serverUrl, syncNow, useSyncStatus } from '../sync/engine';

/** Small status line in the sidebar: synced / syncing / offline with N waiting / sign in again. */
export function SyncBadge() {
  const { t, fmt } = useApp();
  const s = useSyncStatus();
  if (!serverUrl()) return null;
  const label =
    s.state === 'synced' ? t('sync.synced', { time: s.lastSync ? fmt.time(s.lastSync) : '' })
      : s.state === 'syncing' ? t('sync.syncing')
        : s.state === 'offline' ? t('sync.offline')
          : s.state === 'signedOut' ? t('sync.signedOut')
            : s.state === 'error' ? t('sync.error', { e: s.error ?? '' })
              : t('sync.off');
  return (
    <button type="button" className={`sync-badge linkbtn ${s.state}`} onClick={() => void syncNow()} title={[clinicName(), s.waitingFor.length ? t('sync.waitingFor', { names: s.waitingFor.join(', ') }) : ''].filter(Boolean).join('\n')}>
      <span className="dot" aria-hidden="true" />
      <span>{label}{s.pending > 0 && s.state !== 'syncing' && <><br />{t('sync.waiting', { n: s.pending })}</>}{s.serverBehind.length > 0 && <><br />{t('sync.serverOld')}</>}</span>
    </button>
  );
}

/** Settings → Data & backup: where this device syncs to. */
export function SyncPanel() {
  const { t, fmt } = useApp();
  const s = useSyncStatus();
  const url = serverUrl();
  return (
    <Section title={t('sync.title')} icon="cloud" actions={url && <button className="btn sm" onClick={() => void syncNow()}><Icon name="refresh" /> {t('sync.now')}</button>}>
      {!url ? (
        <p className="muted small">{t('sync.none')}</p>
      ) : (
        <>
          <dl className="facts">
            <div><dt>{t('sync.clinic')}</dt><dd>{clinicName() ?? '—'}</dd></div>
            <div><dt>{t('sync.address')}</dt><dd className="ltr">{new URL(url).host}</dd></div>
            <div><dt>{t('sync.lastSync')}</dt><dd>{s.lastSync ? fmt.dateTime(s.lastSync) : t('sync.never')}</dd></div>
            <div><dt>{t('common.status')}</dt><dd>{s.pending > 0 ? t('sync.waiting', { n: s.pending }) : <SyncBadge />}</dd></div>
          </dl>
          {s.rejected > 0 && s.error && <p className="note warn">{t('sync.rejected', { e: s.error })}</p>}
          {s.waitingFor.length > 0 && <p className="note warn">{t('sync.waitingFor', { names: s.waitingFor.join(', ') })}</p>}
          {s.serverBehind.length > 0 && <p className="note warn">{t('sync.serverBehind', { tables: s.serverBehind.join(', ') })}</p>}
        </>
      )}
    </Section>
  );
}
