import { formatDateParts, getHstDateTime, parsePdfWeekHeading, type DateParts } from '@/lib/ccMenuParsing';
import { getCurrentWeekOf } from '@/lib/dateFunctions';
import { inferMenuYear, validCalendarDate } from '@/lib/menuDateRange';
import { openStatusFromEntries } from '@/lib/sdxOpenStatus';
import {
  hoursForWeekday,
  parseSdxOpeningHours,
  selectSpecialHoursForToday,
  type SdxSpecialHours,
} from '@/lib/sdxSpecialHours';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH_PATTERN = [
  'January|February|March|April|May|June|July|August',
  'September|October|November|December|Sept',
  'Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec',
].join('|');

export interface CcClosureDay {
  name?: string;
  specialMessage?: string | null;
}

export interface CcHoursResult {
  hours: 'Open' | 'Closed';
  specialHours: SdxSpecialHours | null;
  closedAllDay: boolean;
}

export function isClosedSpecialMessage(message: string | null | undefined): boolean {
  return /\bclosed\b/i.test(message ?? '');
}

export function ccMenuMarksTodayClosed(
  menu: CcClosureDay[] | null | undefined,
  today: DateParts,
): boolean {
  if (!menu?.length) return false;
  const weekday = new Date(Date.UTC(today.year, today.month, today.day)).getUTCDay();
  const name = WEEKDAYS[weekday];
  const named = menu.find((day) => (day.name ?? '').toLowerCase().includes(name));
  if (named) return isClosedSpecialMessage(named.specialMessage);
  if (weekday < 1 || weekday > 5) return false;
  return isClosedSpecialMessage(menu[weekday - 1]?.specialMessage);
}

function isoDate(year: number, month: number, day: number): string | null {
  if (!validCalendarDate(year, month, day)) return null;
  return formatDateParts({ year, month, day });
}

function addWeekdayInHeading(
  found: Set<string>,
  text: string,
  today: DateParts,
  weekdayIndex: number,
): void {
  const heading = parsePdfWeekHeading(text, today);
  if (!heading) return;
  const start = {
    year: heading.startDate.getFullYear(),
    month: heading.startDate.getMonth(),
    day: heading.startDate.getDate(),
  };
  const startUtc = Date.UTC(start.year, start.month, start.day);
  const endUtc = Date.UTC(
    heading.endDate.getFullYear(),
    heading.endDate.getMonth(),
    heading.endDate.getDate(),
  );
  let delta = weekdayIndex - new Date(startUtc).getUTCDay();
  if (delta < 0) delta += 7;
  const stamp = Date.UTC(start.year, start.month, start.day + delta);
  if (stamp < startUtc || stamp > endUtc) return;
  const date = new Date(stamp);
  const iso = isoDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (iso) found.add(iso);
}

/** Dates a Campus Center PDF marks closed, including banner lines and per-day CLOSED notes. */
export function listPdfClosedDates(text: string, today: DateParts): string[] {
  const found = new Set<string>();
  const heading = parsePdfWeekHeading(text, today);
  const headingYear = heading?.startDate.getFullYear();
  const regions = [
    ...(text.match(/[^\n]{0,40}\bclosed\b[^\n]{0,140}/gi) ?? []),
    ...(text.replace(/\s+/g, ' ').match(/.{0,40}\bclosed\b.{0,140}/gi) ?? []),
  ];
  const monthPattern = new RegExp(
    `\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[ ,]+(\\d{4}))?`,
    'gi',
  );

  regions.forEach((region) => {
    const closedAt = region.search(/\bclosed\b/i);
    const afterClosed = closedAt >= 0 ? region.slice(closedAt) : region;
    for (const match of afterClosed.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
      const month = Number(match[1]) - 1;
      const day = Number(match[2]);
      const explicit = match[3] ? Number(match[3]) + (match[3].length === 2 ? 2000 : 0) : undefined;
      const year = explicit ?? headingYear ?? inferMenuYear(month, undefined, today);
      const iso = isoDate(year, month, day);
      if (iso) found.add(iso);
    }
    monthPattern.lastIndex = 0;
    for (const match of afterClosed.matchAll(monthPattern)) {
      const month = MONTHS.indexOf(match[1].toLowerCase().slice(0, 3));
      if (month < 0) continue;
      const year = match[3] ? Number(match[3]) : headingYear ?? inferMenuYear(month, undefined, today);
      const iso = isoDate(year, month, Number(match[2]));
      if (iso) found.add(iso);
    }
    WEEKDAYS.forEach((name, index) => {
      if (new RegExp(`\\b${name}\\b`, 'i').test(region)) {
        addWeekdayInHeading(found, text, today, index);
      }
    });
  });

  let current: number | null = null;
  text.split(/\n/).forEach((rawLine) => {
    const line = rawLine.trim();
    const header = line.match(/^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
    if (header && line.length <= 48) {
      current = WEEKDAYS.indexOf(header[1].toLowerCase());
      if (/\bclosed\b/i.test(line)) addWeekdayInHeading(found, text, today, current);
      return;
    }
    if (current != null && /\bclosed\b/i.test(line)) {
      addWeekdayInHeading(found, text, today, current);
    }
  });

  return [...found];
}

export function pdfMarksTodayClosed(text: string, today: DateParts): boolean {
  return listPdfClosedDates(text, today).includes(formatDateParts(today));
}

/** Mon–Fri 7:00–14:00 HST when Sodexo has no special hours for today. */
export function regularCcStatus(now: Date): { hours: 'Open' | 'Closed'; closedAllDay: boolean } {
  const hst = getHstDateTime(now);
  const openDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  if (!openDays.includes(hst.weekday)) return { hours: 'Closed', closedAllDay: true };
  const open = hst.minutes >= 7 * 60 && hst.minutes < 14 * 60;
  return { hours: open ? 'Open' : 'Closed', closedAllDay: false };
}

export function resolveCcHoursStatus(input: {
  now: Date;
  seasonal: SdxSpecialHours[];
  menuClosed: boolean;
  pdfClosed: boolean;
}): CcHoursResult {
  const specialHours = selectSpecialHoursForToday(input.seasonal, input.now);
  if (input.menuClosed || input.pdfClosed) {
    return { hours: 'Closed', specialHours, closedAllDay: true };
  }
  if (specialHours) {
    const hst = getHstDateTime(input.now);
    const entries = hoursForWeekday(specialHours.blocks, hst.weekday);
    const status = openStatusFromEntries(entries, hst.minutes);
    return {
      hours: status.open ? 'Open' : 'Closed',
      specialHours,
      closedAllDay: status.closedAllDay,
    };
  }
  const regular = regularCcStatus(input.now);
  return { hours: regular.hours, specialHours: null, closedAllDay: regular.closedAllDay };
}

export interface CcHoursDeps {
  fetchPage: () => Promise<string>;
  readMenu: (weekOf: string) => Promise<CcClosureDay[] | null>;
  readClosurePdf: (html: string) => Promise<string | null>;
}

export async function loadCcHours(now: Date, deps: CcHoursDeps): Promise<CcHoursResult> {
  let html = '';
  try {
    html = await deps.fetchPage();
  } catch (error) {
    console.warn('[cc-hours] Location page unavailable; using the regular schedule', error);
  }

  const seasonal = html ? parseSdxOpeningHours(html).seasonal : [];
  let menuClosed = false;
  try {
    const menu = await deps.readMenu(getCurrentWeekOf(now));
    menuClosed = ccMenuMarksTodayClosed(menu, getHstDateTime(now));
  } catch (error) {
    console.warn('[cc-hours] Menu closure check failed', error);
  }

  const preliminary = resolveCcHoursStatus({ now, seasonal, menuClosed, pdfClosed: false });
  let pdfClosed = false;
  if (preliminary.hours === 'Open' && html) {
    try {
      const text = await deps.readClosurePdf(html);
      pdfClosed = Boolean(text && pdfMarksTodayClosed(text, getHstDateTime(now)));
    } catch (error) {
      console.warn('[cc-hours] PDF closure check failed', error);
    }
  }
  return resolveCcHoursStatus({ now, seasonal, menuClosed, pdfClosed });
}
