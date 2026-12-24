import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Archive, Ban, Bell, Bird, Building2, CalendarDays, Cat, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Cloud, Database, Dog, Download, Ellipsis,
  Eye, EyeOff, FileText, HardDriveDownload, House, KeyRound, Languages, LogOut, Mail, MessageCircle, Monitor, MonitorSmartphone, Moon, PawPrint, Pencil, Phone,
  Pill, Plus, Printer, Rabbit, ReceiptText, RefreshCw, Search, Send, Settings as SettingsIcon, Stethoscope, Sun, Syringe, Tag, Turtle, Upload, UserPlus,
  UsersRound, X, Activity, BedDouble, Biohazard, BookOpen, Boxes, Calculator, ChartColumn, CircleHelp, Clock, Crown, FileDown, FlaskConical, Globe, HeartPulse,
  IdCard, Image as ImageIcon, MapPin, Mic, MicOff, Package, Paperclip, Pause, Play, QrCode as QrIcon, Rat, ShieldAlert, Signature, Siren, Smile, Star, Trash2,
  TriangleAlert, Truck, Video, Zap, Menu as MenuIcon, type LucideIcon,
} from 'lucide-react';
import { useApp, useQuery } from '../lib/app';
import { SPECIES_PHOTO } from '../lib/animals';
import { SPECIES, type Species } from '../db/types';
import { searchPets, type PetOption } from '../db/repo';
import { openWhatsApp } from '../lib/whatsapp';
import { isDesktop, pdfName, platform } from '../lib/platform';
import { QrCode, clinicPageUrl } from './Qr';

// ---------- icons (Lucide, one stroke weight everywhere) ----------
const icons: Record<string, LucideIcon> = {
  home: House, users: UsersRound, calendar: CalendarDays, receipt: ReceiptText, settings: SettingsIcon, plus: Plus, search: Search, phone: Phone,
  chat: MessageCircle, print: Printer, edit: Pencil, x: X, stethoscope: Stethoscope, file: FileText, eye: Eye, eyeOff: EyeOff, send: Send,
  clipboard: ClipboardList, bell: Bell, paw: PawPrint, more: Ellipsis, logout: LogOut, language: Languages, key: KeyRound, sun: Sun, moon: Moon,
  monitor: Monitor, syringe: Syringe, pill: Pill, down: ChevronDown, prev: ChevronLeft, next: ChevronRight, archive: Archive, cloud: Cloud,
  download: Download, upload: Upload, save: HardDriveDownload, mail: Mail, building: Building2, tag: Tag, laptop: MonitorSmartphone,
  database: Database, refresh: RefreshCw, check: Check, ban: Ban, userPlus: UserPlus,
  chart: ChartColumn, box: Package, pdf: FileDown, help: CircleHelp, qr: QrIcon, paperclip: Paperclip, mic: Mic, micOff: MicOff, clock: Clock, smile: Smile,
  trash: Trash2, idcard: IdCard, back: ChevronLeft, leave: LogOut, image: ImageIcon, play: Play, pause: Pause, menu: MenuIcon, bed: BedDouble, warn: TriangleAlert,
  siren: Siren, globe: Globe, sign: Signature, pin: MapPin, truck: Truck, flask: FlaskConical, exam: Activity, dose: Calculator, crown: Crown, packages: Boxes,
  book: BookOpen, video: Video, star: Star,
  AGGRESSIVE: TriangleAlert, ALLERGY: ShieldAlert, INFECTIOUS: Biohazard, DIABETIC: Syringe, HEART: HeartPulse, EPILEPSY: Zap,
  HAMSTER: Rat, TURTLE: Turtle, DOG: Dog, CAT: Cat, BIRD: Bird, RABBIT: Rabbit, REPTILE: Turtle, OTHER: PawPrint,
};
export function Icon({ name }: { name: string }) {
  const I = icons[name] ?? PawPrint;
  return <I className={name === 'prev' || name === 'next' || name === 'send' || name === 'back' ? 'flip' : undefined} strokeWidth={1.75} aria-hidden="true" />;
}

export function PetAvatar({ photo, species, size }: { photo?: string | null; species: string; size?: 'sm' }) {
  const src = photo || SPECIES_PHOTO[species];
  return <span className={`avatar ${size ?? ''} sp-${species}`}>{src ? <img src={src} alt="" /> : <Icon name={species} />}</span>;
}

/** Pick a species by its picture (pet form, pre-diagnosis). */
export function SpeciesPicker({ value, onChange }: { value: Species; onChange: (s: Species) => void }) {
  const { t } = useApp();
  const name = useId();
  return (
    <div className="species-picker" role="radiogroup" aria-label={t('pets.species')}>
      {SPECIES.map((s) => (
        <label key={s} className={value === s ? 'on' : ''}>
          <input type="radio" name={name} checked={value === s} onChange={() => onChange(s)} />
          <PetAvatar species={s} />
          <span>{t(`species.${s}`)}</span>
        </label>
      ))}
    </div>
  );
}

/** Patient alerts as chips: dangers red, chronic conditions amber, each with its own icon and words. Renders nothing without alerts. */
const ALERT_DANGER = new Set(['AGGRESSIVE', 'ALLERGY', 'INFECTIOUS']);
export function PetAlerts({ flags, note, className }: { flags: string | null | undefined; note?: string | null; className?: string }) {
  const { t } = useApp();
  const list = (flags ?? '').split(',').map((f) => f.trim()).filter(Boolean);
  if (!list.length && !note?.trim()) return null;
  return (
    <div className={`pet-alerts ${className ?? ''}`} role="note" aria-label={t('alerts.title')}>
      {list.map((f) => (
        <span key={f} className={`alert-chip ${ALERT_DANGER.has(f) ? 'danger' : 'caution'}`}><Icon name={f in icons && f !== 'OTHER' ? f : 'warn'} /> {t(`alerts.flag.${f}`)}</span>
      ))}
      {note?.trim() && <span className={`alert-chip note ${list.some((f) => ALERT_DANGER.has(f)) ? 'danger' : 'caution'}`}><bdi>{note.trim()}</bdi></span>}
    </div>
  );
}

// ---------- text and layout primitives ----------
/** Short details in a row, separated by commas. Each one keeps its own direction, so Arabic and English mix without scrambling. */
export function Meta({ items, className }: { items: ReactNode[]; className?: string }) {
  const { locale } = useApp();
  const shown = items.filter((x) => x !== null && x !== undefined && x !== false && x !== '');
  return (
    <span className={`meta ${className ?? ''}`}>
      {shown.map((x, i) => (
        <Fragment key={i}>
          {i > 0 && (locale === 'ar' ? '، ' : ', ')}
          <bdi>{x}</bdi>
        </Fragment>
      ))}
    </span>
  );
}

/** A titled panel: one subject per panel, its count and actions in the header. */
export function Section({ title, count, icon, actions, className, children, id }: { title: ReactNode; count?: number; icon?: string; actions?: ReactNode; className?: string; children: ReactNode; id?: string }) {
  return (
    <section className={`section ${className ?? ''}`} id={id}>
      <header>
        <h2>{icon && <Icon name={icon} />}{title}{count !== undefined && <span className="count">{count}</span>}</h2>
        {actions && <div className="row">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Label above value, for reading (not editing) a record. Empty values are left out. */
export function Facts({ items, className }: { items: ([string, ReactNode] | null | false)[]; className?: string }) {
  return (
    <dl className={`facts ${className ?? ''}`}>
      {items.map((x) => x && x[1] !== null && x[1] !== undefined && x[1] !== '' && <div key={x[0]}><dt>{x[0]}</dt><dd>{x[1]}</dd></div>)}
    </dl>
  );
}

/** A clickable row (list item or table row) that also opens with Enter. */
export const rowProps = (open: () => void) => ({
  tabIndex: 0,
  onClick: open,
  onKeyDown: (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.target === e.currentTarget) open();
  },
});

/** Close a popover on Escape or a click outside it. */
export function useDismiss(ref: RefObject<HTMLElement>, open: boolean, close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && fn.current();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && fn.current();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', esc);
    };
  }, [open, ref]);
}

export interface MenuItem { label: string; icon: string; onClick: () => void; danger?: boolean }
/** A button that opens a short list of actions. Arrow keys move through it. */
export function Menu({ label, icon, items, className, iconOnly }: { label: string; icon: string; items: (MenuItem | false | null)[]; className?: string; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => setOpen(false));
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
  }, [open]);
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <div className="menu-wrap" ref={ref} onKeyDown={open ? move : undefined}>
      <button type="button" className={`btn ${className ?? ''} ${iconOnly ? 'icon' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={iconOnly ? label : undefined} title={iconOnly ? label : undefined} onClick={() => setOpen((o) => !o)}>
        <Icon name={icon} />{!iconOnly && <span className="lbl">{label}</span>}
      </button>
      {open && (
        <div className="popover menu" role="menu" aria-label={label}>
          {items.map((i) => i && (
            <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => { setOpen(false); i.onClick(); }}>
              <Icon name={i.icon} /> {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- form primitives ----------
/** Labelled form field. Use group for content with several controls/buttons (a <label> would hijack clicks). */
export function Field({ label, children, hint, error, optional, className, group }: { label: string; children: ReactNode; hint?: string; error?: string | null; optional?: boolean; className?: string; group?: boolean }) {
  const { t } = useApp();
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className={`field ${className ?? ''}`} role={group ? 'group' : undefined} aria-label={group ? label : undefined}>
      <span>
        {label} {optional && <em>({t('common.optional')})</em>}
      </span>
      {children}
      {error ? <small className="err">{error}</small> : hint ? <small className="hint">{hint}</small> : null}
    </Tag>
  );
}

export function Dialog({ title, children, footer, onClose, wide }: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }) {
  const { t } = useApp();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="btn ghost sm icon" onClick={onClose} aria-label={t('common.close')}><Icon name="x" /></button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Confirm({ title, body, confirmLabel, danger, onConfirm, onClose }: { title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel ?? t('common.confirm')}</button>
        </>
      }
    >
      <p>{body}</p>
    </Dialog>
  );
}

export function Badge({ kind, children }: { kind?: 'ok' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={`badge ${kind ?? ''}`}>{children}</span>;
}

const statusKind: Record<string, 'ok' | 'warn' | 'bad' | 'info' | undefined> = {
  PAID: 'ok', PARTIAL: 'warn', UNPAID: 'bad', VOID: undefined, REQUESTED: 'warn', SCHEDULED: 'info', DONE: 'ok', NO_SHOW: 'bad', CANCELLED: undefined,
  ACTIVE: 'ok', DECEASED: undefined, TRANSFERRED: undefined, ARCHIVED: undefined,
};
export function StatusBadge({ ns, value }: { ns: string; value: string }) {
  const { t } = useApp();
  return <Badge kind={statusKind[value]}>{t(`${ns}.${value}`)}</Badge>;
}

/** "Save As PDF" on a printable document; the file is named "<client> - <pet> - <document>.pdf". */
export function SavePdfButton({ owner, pet, doc, size = 'A5', disabled }: { owner: string | null | undefined; pet?: string | null; doc: string; size?: 'A4' | 'A5'; disabled?: boolean }) {
  const { t, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const file = await platform.savePdf(pdfName(owner, pet, doc), size);
      if (file) {
        setSaved(file);
        toast(t('common.pdfSaved', { file: file.split(/[\\/]/).pop() ?? file }));
      }
    } catch {
      toast(t('common.pdfFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="btn no-print" disabled={busy || disabled} onClick={() => void save()}><Icon name="pdf" /> {t('common.savePdf')}</button>
      {isDesktop && saved && <button className="btn sm no-print" onClick={() => platform.showItem(saved)}>{t('settings.showInFolder')}</button>}
    </>
  );
}

/** WhatsApp click-to-chat button. onSent runs after opening (sets reminder_sent_at). */
export function WaButton({ phone, text, onSent, label, small }: { phone: string | null | undefined; text: string; onSent?: () => void; label?: string; small?: boolean }) {
  const { t } = useApp();
  return (
    <button
      type="button"
      className={`btn wa ${small ? 'sm' : ''} ${label === '' ? 'icon' : ''}`}
      aria-label={label === '' ? t('common.whatsapp') : undefined}
      disabled={!phone}
      onClick={(e) => {
        e.stopPropagation();
        if (openWhatsApp(phone, text)) onSent?.();
      }}
      title={t('common.whatsapp')}
    >
      <Icon name="chat" />{label !== '' && <span>{label ?? t('common.whatsapp')}</span>}
    </button>
  );
}

/**
 * The customer ID as a chip that opens the customer (Owner detail). A temporary ID (made offline, not synced yet)
 * shows as "ID after sync".
 */
export function OwnerCode({ code, ownerId, plain }: { code: string | null | undefined; ownerId?: string; plain?: boolean }) {
  const { t } = useApp();
  // No ID yet (a linked laptop waits for the clinic server to number the owner) reads the same as a temporary one.
  if (!code || code.startsWith('TMP-')) return <span className="owner-code pending" title={t('owners.codePendingHint')}>{t('owners.codePending')}</span>;
  if (plain || !ownerId) return <span className="owner-code ltr">{code}</span>;
  return (
    <a className="owner-code ltr" href={`#/owners/${ownerId}`} title={t('owners.code')} onClick={(e) => e.stopPropagation()}>{code}</a>
  );
}

/** Pet search-and-pick used by New visit, appointments and invoices. */
export function PetPicker({ value, onChange, autoFocus }: { value: PetOption | null; onChange: (p: PetOption | null) => void; autoFocus?: boolean }) {
  const { t } = useApp();
  const [q, setQ] = useState('');
  const results = useQuery(() => (q.trim().length >= 1 ? searchPets(q, 12) : []), [q]);
  const ref = useRef<HTMLInputElement>(null);
  if (value)
    return (
      <div className="chosen">
        <PetAvatar species={value.species} size="sm" />
        <div className="main-col">
          <b><bdi>{value.name}</bdi></b>
          <div className="sub"><Meta items={[value.owner_name, value.owner_phone]} /> <OwnerCode code={value.owner_code} plain /></div>
        </div>
        <button type="button" className="btn ghost sm" onClick={() => onChange(null)}>{t('common.edit')}</button>
      </div>
    );
  return (
    <div>
      <div className="searchbox">
        <Icon name="search" />
        <input ref={ref} type="search" value={q} autoFocus={autoFocus} placeholder={t('visits.pickPetHint')} onChange={(e) => setQ(e.target.value)} />
      </div>
      {q.trim() && (
        <div className="picker">
          {results.length === 0 && <div className="empty">{t('common.noResults')}</div>}
          {results.map((p) => (
            <button type="button" key={p.id} onClick={() => onChange(p)} className={p.status !== 'ACTIVE' ? 'greyed' : ''}>
              <PetAvatar species={p.species} size="sm" />
              <span className="main-col">
                <b><bdi>{p.name}</bdi></b>
                <span className="sub"><bdi>{p.owner_name}</bdi> <OwnerCode code={p.owner_code} plain /></span>
              </span>
              <span className="muted small ltr">{p.owner_phone}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Read a picked image, scale it down and return a JPEG data URL (pet photos, clinic logo). */
export function imageToDataUrl(file: File | Blob, max = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/**
 * The bottom of every printed document: the clinic's address (14 Nov 2026, Ahmed: in the footer, not the header) and, at
 * the bottom left, a QR to the clinic's own page (name, who heads it, address, phone, Pay with InstaPay).
 */
export function SheetAddress({ address, qr = true }: { address: string | null | undefined; qr?: boolean }) {
  const { t } = useApp();
  if (!qr) return address ? <div className="foot addr-foot no-qr" dir="auto">{address}</div> : null;
  return (
    <div className="foot addr-foot" dir="auto">
      {address}
      <span className="sheet-qr" dir="ltr"><QrCode text={clinicPageUrl()} size={48} label={t('clinicPage.qrLabel')} /></span>
    </div>
  );
}
