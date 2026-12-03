import { getHstDateTime } from '@/lib/ccMenuParsing';
import { parseOpenChipStatus } from '@/lib/openChipStatus';
import { isCurrentlyOpenStatus } from '@/lib/openHoursStatus';
import {
  hoursForWeekday,
  parseSdxOpeningHours,
  selectSpecialHoursForToday,
  type SdxHourEntry,
  type SdxSpecialHours,
} from '@/lib/sdxSpecialHours';

export interface LocationHoursResult {
  hours: 'Open' | 'Closed';
  specialHours: SdxSpecialHours | null;
  /** True when today has no open interval, rather than a gap between meals. */
  closedAllDay: boolean;
}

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

/** Half-open interval: breakfast 7:00–10:00 is open at 7:00 and closed at 10:00. */
export function timeRangeContains(timeRange: string, minutes: number): boolean {
  const parts = timeRange.split(/\s+-\s+/);
  if (parts.length !== 2) return false;
  const start = clockToMinutes(parts[0]);
  const end = clockToMinutes(parts[1]);
  if (start == null || end == null) return false;
  if (end > start) return minutes >= start && minutes < end;
  return minutes >= start || minutes < end;
}

export function openStatusFromEntries(
  entries: SdxHourEntry[],
  minutes: number,
): { open: boolean; closedAllDay: boolean } {
  const timed = entries.filter((entry) => !entry.closed && entry.timeRange);
  if (timed.length === 0) return { open: false, closedAllDay: true };
  return {
    open: timed.some((entry) => timeRangeContains(entry.timeRange as string, minutes)),
    closedAllDay: false,
  };
}

/**
 * Gateway's server-rendered Open chip stays "Closed" until client JS runs, so the
 * status comes from breakfast, lunch, dinner, and weekend or special brunch windows.
 * Special hours replace the regular meal periods for that day.
 */
export function resolveGatewayStatus(html: string, now = new Date()): LocationHoursResult {
  const opening = parseSdxOpeningHours(html);
  const hst = getHstDateTime(now);
  const specialHours = selectSpecialHoursForToday(opening.seasonal, now);
  if (!specialHours && opening.standard.length === 0) {
    const chip = parseOpenChipStatus(html);
    if (chip && isCurrentlyOpenStatus(chip)) {
      return { hours: 'Open', specialHours: null, closedAllDay: false };
    }
    if (chip) return { hours: 'Closed', specialHours: null, closedAllDay: false };
    return { hours: 'Closed', specialHours: null, closedAllDay: true };
  }
  const entries = hoursForWeekday(specialHours ? specialHours.blocks : opening.standard, hst.weekday);
  const status = openStatusFromEntries(entries, hst.minutes);
  return {
    hours: status.open ? 'Open' : 'Closed',
    specialHours,
    closedAllDay: status.closedAllDay,
  };
}
