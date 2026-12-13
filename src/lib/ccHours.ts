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

const FULL_DAY = 'monday|tuesday|wednesday|thursday|friday';
const SHORT_DAY = 'mon|tue|wed|thu(?:rs)?|fri';
const DAY_START = new RegExp(
  `^(?:(${FULL_DAY})|(${SHORT_DAY}))\\b(?:[\\s,:-]+(\\d{1,2})\\/(\\d{1,2}))?`,
  'i',
);

function weekdayIndexFromHeader(token: string): number {
  const key = token.toLowerCase();
  if (key.startsWith('mon')) return 1;
  if (key.startsWith('tue')) return 2;
  if (key.startsWith('wed')) return 3;
  if (key.startsWith('thu')) return 4;
  return 5;
}

function addDatesFromClause(
  found: Set<string>,
  clause: string,
  today: DateParts,
  headingYear: number | undefined,
  source: string,
): void {
  for (const match of clause.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const month = Number(match[1]) - 1;
    const day = Number(match[2]);
    const explicit = match[3] ? Number(match[3]) + (match[3].length === 2 ? 2000 : 0) : undefined;
    const year = explicit ?? headingYear ?? inferMenuYear(month, undefined, today);
    const iso = isoDate(year, month, day);
    if (iso) found.add(iso);
  }
  const monthPattern = new RegExp(
    `\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[ ,]+(\\d{4}))?`,
    'gi',
  );
  for (const match of clause.matchAll(monthPattern)) {
    const month = MONTHS.indexOf(match[1].toLowerCase().slice(0, 3));
    if (month < 0) continue;
    const year = match[3] ? Number(match[3]) : headingYear ?? inferMenuYear(month, undefined, today);
    const iso = isoDate(year, month, Number(match[2]));
    if (iso) found.add(iso);
  }
  WEEKDAYS.forEach((name, index) => {
    if (new RegExp(`\\b${name}\\b`, 'i').test(clause)) {
      addWeekdayInHeading(found, source, today, index);
    }
  });
}

type PdfDayBlock = {
  index: number;
  month?: number;
  day?: number;
  lines: string[];
};

/**
 * Dates a Campus Center PDF marks closed.
 * A day header (`Mon` / `Monday`, then `MM/DD`) is closed only when CLOSED is inside
 * that day's own block. Whole-week notes have to say CLOSED FOR.
 */
export function listPdfClosedDates(text: string, today: DateParts): string[] {
  const found = new Set<string>();
  const heading = parsePdfWeekHeading(text, today);
  const headingYear = heading?.startDate.getFullYear();
  const lines = text.split(/\r?\n/);

  lines.forEach((rawLine, index) => {
    if (!/closed\s+for\b/i.test(rawLine)) return;
    let clause = rawLine;
    const next = lines[index + 1]?.trim() ?? '';
    if (next && !DAY_START.test(next) && !/^\d{1,2}\/\d{1,2}\b/.test(next)) {
      clause = `${clause} ${next}`;
    }
    addDatesFromClause(found, clause, today, headingYear, text);
  });

  const blocks: PdfDayBlock[] = [];
  let current: PdfDayBlock | null = null;
  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    const header = line.match(DAY_START);
    if (header) {
      const token = header[1] || header[2];
      current = {
        index: weekdayIndexFromHeader(token),
        month: header[3] ? Number(header[3]) - 1 : undefined,
        day: header[4] ? Number(header[4]) : undefined,
        lines: [line],
      };
      blocks.push(current);
      return;
    }
    if (!current) return;
    if (current.month == null) {
      const date = line.match(/^(\d{1,2})\/(\d{1,2})\b/);
      if (date) {
        current.month = Number(date[1]) - 1;
        current.day = Number(date[2]);
      }
    }
    current.lines.push(line);
  });

  blocks.forEach((block) => {
    if (!/\bclosed\b/i.test(block.lines.join('\n'))) return;
    if (block.month != null && block.day != null) {
      const year = headingYear ?? inferMenuYear(block.month, undefined, today);
      const iso = isoDate(year, block.month, block.day);
      if (iso) found.add(iso);
      return;
    }
    addWeekdayInHeading(found, text, today, block.index);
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
