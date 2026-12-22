import { getHstDateTime, DateParts } from '@/lib/ccMenuParsing';
import { translateSpecialHourLabel } from '@/lib/sdxSpecialHoursCopy';

export interface SdxTimeOfDay {
  hour: string;
  minute: string;
  period: string;
}

export interface SdxHourEntry {
  label: string;
  timeRange: string | null;
  closed: boolean;
  /** Open for the whole day when Sodexo sends allDay without a clock range. */
  allDay?: boolean;
}

export interface SdxSpecialHoursBlock {
  daysLabel: string;
  /** Weekdays this block applies to. A first/last pair such as Monday–Sunday covers the days between. */
  days: string[];
  hours: SdxHourEntry[];
}

export interface SdxSpecialHours {
  dateRangeLabel: string;
  from: string;
  to: string;
  blocks: SdxSpecialHoursBlock[];
}

interface RawDay {
  key?: string;
  value?: string;
}

interface RawHour {
  allDay?: boolean | string | { value?: string };
  startTime?: SdxTimeOfDay;
  finishTime?: SdxTimeOfDay;
  label?: string;
}

interface RawOpeningBlock {
  days?: Array<RawDay | string>;
  hours?: RawHour[];
}

interface RawOpeningHours {
  standardHours?: RawOpeningBlock[];
  seasonalHours?: RawSeasonalHours[];
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface RawSeasonalHours {
  from?: string;
  to?: string;
  openingHours?: RawOpeningBlock[];
}

function extractPreloadedState(html: string): unknown | null {
  const marker = 'window.__PRELOADED_STATE__ = ';
  const start = html.indexOf(marker);
  if (start < 0) {
    return null;
  }

  let i = start + marker.length;
  let depth = 0;
  let inStr = false;
  let esc = false;

  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (c === '\\') {
        esc = true;
        continue;
      }
      if (c === '"') {
        inStr = false;
      }
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c === '{') {
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) {
        i += 1;
        break;
      }
    }
  }

  try {
    return JSON.parse(html.slice(start + marker.length, i));
  } catch {
    return null;
  }
}

function toDateParts(iso: string): DateParts | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return null;
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]) - 1,
    day: Number(match[3]),
  };
}

function compareDateParts(a: DateParts, b: DateParts): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function isTodayWithinSeason(today: DateParts, fromIso: string, toIso: string): boolean {
  const from = toDateParts(fromIso);
  const to = toDateParts(toIso);
  if (!from || !to) {
    return false;
  }
  return compareDateParts(today, from) >= 0 && compareDateParts(today, to) <= 0;
}

function formatDisplayDate(iso: string): string {
  const parts = toDateParts(iso);
  if (!parts) {
    return iso;
  }
  const mm = String(parts.month + 1).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${mm}/${dd}/${parts.year}`;
}

function formatTime(time?: SdxTimeOfDay): string | null {
  if (!time?.hour || !time?.minute || !time?.period) {
    return null;
  }
  return `${time.hour}:${time.minute} ${time.period}`;
}

function rawDayLabel(day: RawDay | string): string | null {
  if (typeof day === 'string') return day.trim() || null;
  const value = day?.value?.trim();
  return value || null;
}

function canonicalWeekday(name: string): string | null {
  return WEEKDAYS.find((day) => day.toLowerCase() === name.trim().toLowerCase()) ?? null;
}

/** Sodexo often sends only the first and last day. Monday + Sunday means the whole week. */
export function expandWeekdayNames(names: string[]): string[] {
  const canonical = names.map(canonicalWeekday).filter((name): name is string => Boolean(name));
  if (canonical.length === 0) return [...WEEKDAYS];
  if (canonical.length === 1) return [canonical[0]];
  const start = WEEKDAYS.indexOf(canonical[0]);
  const end = WEEKDAYS.indexOf(canonical[canonical.length - 1]);
  const expanded: string[] = [];
  for (let step = 0; step < WEEKDAYS.length; step += 1) {
    const index = (start + step) % WEEKDAYS.length;
    expanded.push(WEEKDAYS[index]);
    if (index === end) break;
  }
  return expanded;
}

function formatDaysLabel(days: Array<RawDay | string> = []): string {
  const names = days.map(rawDayLabel).filter((name): name is string => Boolean(name));

  if (names.length === 0) {
    return 'All days';
  }
  if (names.length === 1) {
    return names[0];
  }
  return `${names[0]} - ${names[names.length - 1]}`;
}

export function blockIncludesWeekday(block: SdxSpecialHoursBlock, weekday: string): boolean {
  const days = block.days?.length ? block.days : expandWeekdayNames(
    block.daysLabel === 'All days' ? [] : block.daysLabel.split(/\s+-\s+/),
  );
  return days.some((day) => day.toLowerCase() === weekday.toLowerCase());
}

function readAllDay(value: RawHour['allDay']): boolean | null {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  if (value && typeof value === 'object') {
    if (/^true$/i.test(value.value ?? '')) return true;
    if (/^false$/i.test(value.value ?? '')) return false;
  }
  return null;
}

function formatHourEntry(hour: RawHour): SdxHourEntry {
  const label = (hour.label || '').replace(/\s*:\s*$/, '').trim();
  const start = formatTime(hour.startTime);
  const finish = formatTime(hour.finishTime);

  if (typeof hour.allDay === 'object' && hour.allDay?.value
    && !/^(true|false)$/i.test(hour.allDay.value)) {
    return {
      label: hour.allDay.value,
      timeRange: null,
      closed: /closed/i.test(hour.allDay.value),
    };
  }

  if (start && finish) {
    return { label, timeRange: `${start} - ${finish}`, closed: false };
  }

  if (readAllDay(hour.allDay) === true) {
    return { label, timeRange: null, closed: false, allDay: true };
  }

  // No clock range, including allDay "false", means the period is closed.
  return { label: label || 'Closed', timeRange: null, closed: true };
}

const EARLY_MORNING_MINUTES = 5 * 60;

export function clockToMinutes(clock: string): number | null {
  const match = clock.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  const minute = Number(match[2]);
  const rawHour = Number(match[1]);
  if (rawHour < 1 || rawHour > 12 || minute > 59) return null;
  let hour = rawHour % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  return hour * 60 + minute;
}

/** Null when the range is equal or inverted and not an early-morning overnight close. */
export function timeRangeBounds(timeRange: string): { start: number; end: number } | null {
  const parts = timeRange.split(/\s+-\s+/);
  if (parts.length !== 2) return null;
  const start = clockToMinutes(parts[0]);
  const end = clockToMinutes(parts[1]);
  if (start == null || end == null || end === start) return null;
  if (end < start && end >= EARLY_MORNING_MINUTES) {
    console.warn(`[hours] Ignoring inverted time range "${timeRange}"`);
    return null;
  }
  return { start, end };
}

/** Half-open interval: breakfast 7:00–10:00 is open at 7:00 and closed at 10:00. */
export function timeRangeContains(timeRange: string, minutes: number): boolean {
  const bounds = timeRangeBounds(timeRange);
  if (!bounds) return false;
  if (bounds.end > bounds.start) return minutes >= bounds.start && minutes < bounds.end;
  return minutes >= bounds.start || minutes < bounds.end;
}

function normalizeBlocks(blocks: RawOpeningBlock[] | undefined): SdxSpecialHoursBlock[] {
  return (blocks || [])
    .map((block) => {
      const names = (block.days || []).map(rawDayLabel).filter((name): name is string => Boolean(name));
      return {
        daysLabel: formatDaysLabel(block.days),
        days: expandWeekdayNames(names),
        hours: (block.hours || []).map(formatHourEntry),
      };
    })
    .filter((block) => block.hours.length > 0);
}

function normalizeSeasonalHours(entry: RawSeasonalHours): SdxSpecialHours | null {
  if (!entry.from || !entry.to || !Array.isArray(entry.openingHours)) {
    return null;
  }

  const blocks = normalizeBlocks(entry.openingHours);

  if (blocks.length === 0) {
    return null;
  }

  return {
    from: entry.from,
    to: entry.to,
    dateRangeLabel: `${formatDisplayDate(entry.from)} - ${formatDisplayDate(entry.to)}`,
    blocks,
  };
}

function findOpeningHours(value: unknown): RawOpeningHours | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findOpeningHours(value[index]);
      if (found) return found;
    }
    return null;
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.standardHours) || Array.isArray(record.seasonalHours)) {
    return record as RawOpeningHours;
  }
  const nested = Object.entries(record);
  for (let index = 0; index < nested.length; index += 1) {
    const [key, child] = nested[index];
    if (key === 'standardHours' || key === 'seasonalHours') continue;
    const found = findOpeningHours(child);
    if (found) return found;
  }
  return null;
}

function seasonLength(entry: SdxSpecialHours): number {
  const from = toDateParts(entry.from);
  const to = toDateParts(entry.to);
  if (!from || !to) return Number.MAX_SAFE_INTEGER;
  return Date.UTC(to.year, to.month, to.day) - Date.UTC(from.year, from.month, from.day);
}

export interface SdxOpeningHours {
  standard: SdxSpecialHoursBlock[];
  seasonal: SdxSpecialHours[];
}

export function parseSdxOpeningHours(html: string): SdxOpeningHours {
  const state = extractPreloadedState(html);
  const root = state ? findOpeningHours(state) : null;
  if (!root) return { standard: [], seasonal: [] };
  return {
    standard: normalizeBlocks(root.standardHours),
    seasonal: (root.seasonalHours || [])
      .map(normalizeSeasonalHours)
      .filter((entry): entry is SdxSpecialHours => entry !== null),
  };
}

export function hoursForWeekday(blocks: SdxSpecialHoursBlock[], weekday: string): SdxHourEntry[] {
  return blocks
    .filter((block) => blockIncludesWeekday(block, weekday))
    .flatMap((block) => block.hours);
}

/**
 * The shortest special-hours window that lists today's weekday wins, so a one-day
 * holiday overrides a longer seasonal schedule that covers the same date.
 */
export function selectSpecialHoursForToday(
  seasonal: SdxSpecialHours[],
  now = new Date(),
): SdxSpecialHours | null {
  const today = getHstDateTime(now);
  const applicable = seasonal
    .filter((entry) => isTodayWithinSeason(today, entry.from, entry.to))
    .filter((entry) => entry.blocks.some((block) => blockIncludesWeekday(block, today.weekday)));
  if (applicable.length === 0) return null;
  applicable.sort((left, right) => seasonLength(left) - seasonLength(right));
  return applicable[0];
}

export function specialHoursCoverDate(specialHours: SdxSpecialHours, today: DateParts): boolean {
  return isTodayWithinSeason(today, specialHours.from, specialHours.to);
}

/** Label and time range for today's special hours, for the location header. */
export function describeTodaySpecialHours(
  specialHours: SdxSpecialHours | null,
  now = new Date(),
): { label: string; timeRange: string | null } | null {
  if (!specialHours) return null;
  const hst = getHstDateTime(now);
  if (!specialHoursCoverDate(specialHours, hst)) return null;
  const entries = hoursForWeekday(specialHours.blocks, hst.weekday);
  if (entries.length === 0) return null;
  const labels = [...new Set(entries
    .map((entry) => entry.label.trim())
    .filter((label) => label && !/^hours$/i.test(label)))];
  const ranges = entries
    .map((entry) => entry.timeRange)
    .filter((range): range is string => range != null && timeRangeBounds(range) != null);
  if (labels.length === 0 && ranges.length === 0) return null;
  return {
    label: labels.join(' · '),
    timeRange: ranges.length ? ranges.join(' · ') : null,
  };
}

export function formatSpecialHoursSummary(
  summary: { label: string; timeRange: string | null },
  language = 'English',
): string {
  const label = translateSpecialHourLabel(summary.label, language);
  if (label && summary.timeRange) return `${label} · ${summary.timeRange}`;
  return summary.timeRange || label;
}

/**
 * Parse the special-hours block that applies today (HST) from a Sodexo location page.
 */
export function parseSdxSpecialHours(html: string, now = new Date()): SdxSpecialHours | null {
  return selectSpecialHoursForToday(parseSdxOpeningHours(html).seasonal, now);
}

/** Sodexo placeholder / closed-day item names that should not count as real menu content. */
export function isSdxPlaceholderItemName(formalName: string | null | undefined): boolean {
  const normalized = (formalName || '').trim().toLowerCase();
  return !normalized || normalized === 'have a nice day';
}

type SdxVisibleItem = { formalName?: string | null };
type SdxVisibleGroup = { name?: string | null; items?: SdxVisibleItem[] | null };
type SdxVisibleMeal = { groups?: SdxVisibleGroup[] | null };

export function sdxMealHasVisibleItems(meal: SdxVisibleMeal | null | undefined): boolean {
  if (!meal?.groups?.length) return false;
  return meal.groups.some((group) => (
    Boolean(group?.name?.trim())
    && (group.items ?? []).some((item) => !isSdxPlaceholderItemName(item?.formalName))
  ));
}

export function sdxDayHasVisibleMeals(day: { meals?: SdxVisibleMeal[] | null } | null | undefined): boolean {
  return (day?.meals ?? []).some(sdxMealHasVisibleItems);
}

/** True when the week has no real food items (empty days, empty groups, or placeholders only). */
export function isSdxMenuBlank(weekMenu: { meals?: SdxVisibleMeal[] | null }[] | null | undefined): boolean {
  if (!weekMenu || weekMenu.length === 0) {
    return true;
  }
  return !weekMenu.some(sdxDayHasVisibleMeals);
}
