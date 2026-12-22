// Clinic working days and hours (change request, 15 Dec 2026). The Admin sets them in Settings → Working hours;
// they are stored in clinic_settings.working_hours (synced) and used by Appointments, the dashboard, visit follow-ups,
// and on the clinic server by online booking and the clinic page (server/booking.mjs reads the same JSON).
// Times are clinic-local 'HH:MM'. A closing time of 00:00 means midnight (end of that day).
import { parseDateStr, toDateStr } from './dates';
import info from './clinic-info.json';

export interface DayHours { open: string; close: string }
/** Index = day of the week as Date.getDay() gives it: 0 Sunday … 6 Saturday. null = closed. */
export type WeekHours = (DayHours | null)[];

/** Before the Admin sets anything: the clinic's published hours (clinic-info.json → hours, also online booking's). */
export const DEFAULT_HOURS: WeekHours = Array.from({ length: 7 }, (_, day) =>
  info.hours.days.includes(day) ? { open: info.hours.from, close: info.hours.to } : null);
/** The Egyptian week, Saturday first, for showing the days in order. */
export const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function parseHours(json: string | null | undefined): WeekHours {
  if (!json) return DEFAULT_HOURS;
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v) || v.length !== 7) return DEFAULT_HOURS;
    return v.map((d) => (d && typeof d === 'object' && HHMM.test((d as DayHours).open) && HHMM.test((d as DayHours).close) ? { open: (d as DayHours).open, close: (d as DayHours).close } : null));
  } catch {
    return DEFAULT_HOURS;
  }
}
export const stringifyHours = (w: WeekHours) => JSON.stringify(w.map((d) => (d ? { open: d.open, close: d.close } : null)));

/** 'HH:MM' → minutes after midnight. */
export const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Opening and closing as minutes after midnight (closing 00:00 = 1440). */
export function span(d: DayHours): { from: number; to: number } {
  const from = toMinutes(d.open);
  const to = d.close === '00:00' ? 1440 : toMinutes(d.close);
  return { from, to };
}
/** A day's hours make sense: it closes after it opens (00:00 = midnight). */
export const validDay = (d: DayHours) => HHMM.test(d.open) && HHMM.test(d.close) && span(d).to > span(d).from;

export const hoursOn = (w: WeekHours, dateStr: string): DayHours | null => w[parseDateStr(dateStr).getDay()] ?? null;
export const isOpenDay = (w: WeekHours, dateStr: string) => !!hoursOn(w, dateStr);
export const anyOpenDay = (w: WeekHours) => w.some(Boolean);

/** Whole-hour rows for the day view: the day's hours, or (closed day) the widest hours of the week. */
export function hourRows(w: WeekHours, dateStr: string): number[] {
  const d = hoursOn(w, dateStr);
  const spans = (d ? [d] : w.filter((x): x is DayHours => !!x)).map(span);
  if (!spans.length) return Array.from({ length: 13 }, (_, i) => 9 + i);
  const from = Math.floor(Math.min(...spans.map((s) => s.from)) / 60);
  const to = Math.ceil(Math.max(...spans.map((s) => s.to)) / 60);
  return Array.from({ length: Math.max(1, to - from) }, (_, i) => from + i);
}

/** Is an appointment at this local time ('YYYY-MM-DDTHH:MM'), lasting durationMin, inside the working hours? */
export function withinHours(w: WeekHours, local: string, durationMin = 0): boolean {
  const d = hoursOn(w, local.slice(0, 10));
  if (!d) return false;
  const { from, to } = span(d);
  const start = toMinutes(local.slice(11, 16));
  return start >= from && start + durationMin <= to;
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/**
 * A sensible time for a new appointment on dateStr: the next whole hour from now if that is today and still
 * inside the hours, otherwise the opening time. (Closed day or no hours: the next whole hour, at least 09:00.)
 */
export function suggestTime(w: WeekHours, dateStr: string, now = new Date()): string {
  const d = hoursOn(w, dateStr);
  const isToday = dateStr === toDateStr(now);
  const nextHour = (now.getHours() + 1) * 60;
  if (!d) return `${dateStr}T${hhmm(isToday ? Math.min(Math.max(nextHour, 540), 23 * 60) : 540)}`;
  const { from, to } = span(d);
  if (isToday && nextHour > from && nextHour < to) return `${dateStr}T${hhmm(nextHour)}`;
  return `${dateStr}T${hhmm(from)}`;
}

/**
 * Move a local time onto working hours: a closed day rolls forward to the next open day (same time), and a time
 * before opening or after closing becomes the opening time. Unchanged when the clinic has no open day at all.
 */
export function onWorkingTime(w: WeekHours, local: string): string {
  if (!anyOpenDay(w)) return local;
  let date = local.slice(0, 10);
  let time = local.slice(11, 16) || '10:00';
  for (let i = 0; i < 7 && !isOpenDay(w, date); i++) {
    const d = parseDateStr(date);
    d.setDate(d.getDate() + 1);
    date = toDateStr(d);
  }
  const { from, to } = span(hoursOn(w, date)!);
  const m = toMinutes(time);
  if (m < from || m >= to) time = hhmm(from);
  return `${date}T${time}`;
}

/** 'HH:MM' shown in the user's language through the app's time formatter (00:00 as closing = midnight). */
export function clock(fmtTime: (iso: string) => string, hhmmValue: string): string {
  const d = new Date(2000, 0, 1, Number(hhmmValue.slice(0, 2)), Number(hhmmValue.slice(3, 5)));
  return fmtTime(d.toISOString());
}
/** Long weekday name for a day index (0 Sunday). 4 Jan 2026 was a Sunday. */
export function weekdayName(locale: 'ar' | 'en', day: number, style: 'long' | 'short' = 'long'): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-GB', { weekday: style }).format(new Date(2026, 0, 4 + day));
}
