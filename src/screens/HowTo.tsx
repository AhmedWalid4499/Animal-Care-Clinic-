// "How to use" (change request, 15 Dec 2026): training videos for the staff, in two groups: using the app, and the
// lab. Everyone can watch; the Admin adds, renames, replaces and removes them. Files: src/lib/videos.ts. The lab
// module guides come with the app (BUILTIN_VIDEOS) and can't be removed.
import { useEffect, useState } from 'react';
import { useApp, useQuery } from '../lib/app';
import { addHelpVideo, archiveHelpVideo, listHelpVideos, replaceHelpVideo, updateHelpVideo } from '../db/repo';
import { uuid } from '../db/core';
import { VIDEO_CATEGORIES, type HelpVideo, type VideoCategory } from '../db/types';
import { Confirm, Dialog, Field, Icon } from '../components/ui';
import { PHOTO_CREDITS, PHOTO_LICENCE } from '../lib/animals';
import { PageHead } from '../components/Layout';
import { isDesktop } from '../lib/platform';
import { BUILTIN_VIDEOS, MAX_VIDEO_BYTES, builtinSrc, hasBuiltinVideos, forgetVideo, keepVideo, openInPlayer, pickVideo, syncVideos, useVideoFiles, videoSrc, waitingUpload, type BuiltinVideo, type PickedVideo } from '../lib/videos';
import { isOnlineLinked, serverUrl, syncNow } from '../sync/engine';

export function HowTo() {
  const { t, isAdmin } = useApp();
  const videos = useQuery(() => listHelpVideos());
  const [adding, setAdding] = useState<VideoCategory | null>(null);
  const [editing, setEditing] = useState<HelpVideo | null>(null);
  useEffect(() => {
    void syncVideos();
  }, []);
  return (
    <div className="page">
      <PageHead title={t('howto.title')} sub={t('howto.sub')} />
      {VIDEO_CATEGORIES.map((cat) => {
        const list = videos.filter((v) => v.category === cat);
        const builtins = hasBuiltinVideos ? BUILTIN_VIDEOS.filter((b) => b.category === cat) : [];
        const count = list.length + builtins.length;
        return (
          <section key={cat} className="section">
            <header>
              <h2>{t(`howto.cat.${cat}`)} <span className="count">{count || ''}</span></h2>
              {isAdmin && <button className="btn sm" onClick={() => setAdding(cat)}><Icon name="plus" /> {t('howto.add')}</button>}
            </header>
            {count === 0 ? (
              <p className="empty">{isAdmin ? t('howto.emptyAdmin') : t('howto.empty')}</p>
            ) : (
              <div className="videos">
                {builtins.map((b) => <BuiltinCard key={b.key} b={b} />)}
                {list.map((v) => <VideoCard key={v.id} v={v} onEdit={() => setEditing(v)} />)}
              </div>
            )}
          </section>
        );
      })}
      <details className="credits">
        <summary>{t('howto.credits')}</summary>
        <p className="muted small">{t('howto.creditsHint')} <a href={PHOTO_LICENCE} target="_blank" rel="noreferrer">CC BY 2.0</a></p>
        <ul>
          {PHOTO_CREDITS.map((c) => <li key={c.url}><span>{t(`species.${c.species}`)}</span> <a href={c.url} target="_blank" rel="noreferrer"><bdi>{c.title}</bdi></a> <bdi>{c.by}</bdi></li>)}
        </ul>
      </details>
      {adding && <VideoDialog category={adding} onClose={() => setAdding(null)} />}
      {editing && <VideoDialog video={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** A video that comes with the app: in the app's language, with a switch to the other one. */
function BuiltinCard({ b }: { b: BuiltinVideo }) {
  const { t, locale } = useApp();
  const [inLang, setInLang] = useState<'ar' | 'en'>(locale === 'en' ? 'en' : 'ar');
  const [broken, setBroken] = useState(false);
  const src = builtinSrc(b.files[inLang]);
  return (
    <article className="video-card builtin">
      <div className="player">
        {src && !broken ? (
          <video key={src} src={src} controls preload="metadata" playsInline controlsList="nodownload" onError={() => setBroken(true)} />
        ) : (
          <div className="placeholder">
            <Icon name="play" />
            <span>{broken ? (serverUrl() || isDesktop ? t('howto.cantPlay') : t('howto.offline')) : t('howto.notHere')}</span>
          </div>
        )}
      </div>
      <div className="meta">
        <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <b className="spacer">{t(`howto.builtinVideos.${b.key}.title`)}</b>
          <span className="seg" role="group">
            {(['ar', 'en'] as const).map((l) => (
              <button key={l} type="button" className={l === inLang ? 'on' : ''} aria-pressed={l === inLang} lang={l}
                onClick={() => { setInLang(l); setBroken(false); }}>
                {t(`howto.inLang.${l}`)}
              </button>
            ))}
          </span>
        </div>
        <p className="muted small">{t(`howto.builtinVideos.${b.key}.desc`)}</p>
        <div className="faint small">{t('howto.builtin')}</div>
      </div>
    </article>
  );
}

const mb = (bytes: number | null) =>
  !bytes ? '' : bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(bytes < 10 * 1048576 ? 1 : 0)} MB`;
const pct = (done: number, total: number) => (total ? Math.min(100, Math.round((done / total) * 100)) : 0);

function VideoCard({ v, onEdit }: { v: HelpVideo; onEdit: () => void }) {
  const { t, isAdmin, fmt } = useApp();
  const files = useVideoFiles();
  const local = files.local.has(v.id);
  const onServer = !!files.server?.has(v.id);
  const transfer = files.transfers.get(v.id);
  const failed = files.failed.get(v.id);
  const [src, setSrc] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [playerNote, setPlayerNote] = useState<string | null>(null);
  // Once playing, keep the source (a finished background download must not restart the video).
  useEffect(() => {
    if (src && !broken) return;
    let live = true;
    void videoSrc(v.id).then((s) => {
      if (live && s && s !== src) {
        setSrc(s);
        setBroken(false);
      }
    });
    return () => {
      live = false;
    };
  }, [v.id, local, onServer, src, broken]);

  let status: string | null = null;
  if (transfer) status = t(transfer.dir === 'up' ? 'howto.uploading' : 'howto.downloading', { p: pct(transfer.done, transfer.total) });
  else if (failed && isAdmin) status = t(`howto.failed.${['TOO_LARGE', 'ADMIN_ONLY', 'OFFLINE'].includes(failed) ? failed : 'other'}`, { e: failed });
  else if (!local && onServer && isDesktop) status = t('howto.streaming');
  else if (local && serverUrl() && files.server && !onServer) status = t('howto.notUploadedYet');

  return (
    <article className="video-card">
      <div className="player">
        {src && !broken ? (
          <video src={src} controls preload="metadata" playsInline controlsList="nodownload" onError={() => setBroken(true)} />
        ) : (
          <div className="placeholder">
            <Icon name="play" />
            <span>
              {broken
                ? t('howto.cantPlay')
                : waitingUpload(v.id)
                  ? t('howto.uploadWaiting')
                  : serverUrl()
                    ? isOnlineLinked() ? (files.server ? t('howto.notOnServer') : t('howto.checking')) : t('howto.offline')
                    : t('howto.notHere')}
            </span>
            {broken && isDesktop && local && (
              <button className="btn sm" onClick={async () => { const r = await openInPlayer(v.id); setPlayerNote(r === true ? null : String(r)); }}>
                {t('howto.openPlayer')}
              </button>
            )}
            {playerNote && <small>{playerNote}</small>}
          </div>
        )}
      </div>
      <div className="meta">
        <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <b className="spacer">{v.title}</b>
          {isAdmin && (
            <button className="btn ghost sm" onClick={onEdit} aria-label={`${t('common.edit')} ${v.title}`}>
              <Icon name="edit" />
            </button>
          )}
        </div>
        {v.description && <p className="muted small">{v.description}</p>}
        <div className="faint small">
          {v.size_bytes ? <><bdi>{mb(v.size_bytes)}</bdi>, </> : null}
          <bdi>{fmt.date(v.created_at)}</bdi>
          {status && <span className={transfer ? 'transfer' : failed ? 'bad-text' : ''}>, {status}</span>}
        </div>
        {transfer && <progress max={100} value={pct(transfer.done, transfer.total)} aria-label={status ?? ''} />}
      </div>
    </article>
  );
}

/** Add a video (category, title, file), or edit one: rename, move to the other group, replace the file, remove. */
function VideoDialog({ video, category, onClose }: { video?: HelpVideo; category?: VideoCategory; onClose: () => void }) {
  const { t, toast, user } = useApp();
  const [f, setF] = useState({ category: video?.category ?? category ?? 'APP', title: video?.title ?? '', description: video?.description ?? '' });
  const [file, setFile] = useState<PickedVideo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const choose = async () => {
    const p = await pickVideo();
    if (!p) return;
    if (p.size > MAX_VIDEO_BYTES) {
      setErr(t('howto.tooLarge', { size: mb(p.size) }));
      return;
    }
    setErr(null);
    setFile(p);
    if (!f.title.trim()) setF({ ...f, title: p.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') });
  };
  const after = () => {
    // Send the record now; its file follows (syncVideos runs after every sync).
    if (isOnlineLinked()) void syncNow();
    else void syncVideos();
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (file) {
        const id = uuid();
        await keepVideo(id, file);
        const row = { id, ...f, file_name: file.name, mime_type: file.mime, size_bytes: file.size };
        if (video) replaceHelpVideo(video.id, row, user?.id ?? null);
        else addHelpVideo(row, user?.id ?? null);
        if (video) void forgetVideo(video.id);
      } else if (video) updateHelpVideo(video.id, f);
      after();
      toast(t('app.saved'));
      onClose();
    } catch (e) {
      setErr((e as Error).message === 'COPY_FAILED' ? t('howto.copyFailed') : String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const canSave = !!f.title.trim() && (!!video || !!file) && !busy;
  return (
    <Dialog
      title={video ? t('howto.edit') : t('howto.add')}
      onClose={() => !busy && onClose()}
      footer={
        <>
          {video && <button className="btn danger" disabled={busy} onClick={() => setConfirmRemove(true)}>{t('howto.remove')}</button>}
          <span className="spacer" />
          <button className="btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={!canSave} onClick={save}>{busy ? t('howto.saving') : t('common.save')}</button>
        </>
      }
    >
      {err && <p className="note bad">{err}</p>}
      <div className="grid">
        <Field label={t('howto.file')} group hint={t('howto.fileHint')}>
          <div className="row">
            <button type="button" className="btn" onClick={choose} disabled={busy}>
              <Icon name="play" /> {file ? t('howto.chooseOther') : video ? t('howto.replaceFile') : t('howto.chooseFile')}
            </button>
            <span className="muted small" style={{ wordBreak: 'break-all' }}>
              {file ? <><bdi>{file.name}</bdi>, <bdi>{mb(file.size)}</bdi></> : video ? <><bdi>{video.file_name}</bdi>, <bdi>{mb(video.size_bytes)}</bdi></> : ''}
            </span>
          </div>
        </Field>
        <Field label={t('howto.group')}>
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as VideoCategory })}>
            {VIDEO_CATEGORIES.map((c) => <option key={c} value={c}>{t(`howto.cat.${c}`)}</option>)}
          </select>
        </Field>
        <Field label={t('howto.videoTitle')}>
          <input type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label={t('howto.description')} optional>
          <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} />
        </Field>
      </div>
      {confirmRemove && video && (
        <Confirm
          title={t('howto.remove')}
          body={t('howto.removeConfirm', { title: video.title })}
          confirmLabel={t('howto.remove')}
          danger
          onClose={() => setConfirmRemove(false)}
          onConfirm={() => {
            archiveHelpVideo(video.id);
            void forgetVideo(video.id);
            after();
            toast(t('howto.removed'));
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}
