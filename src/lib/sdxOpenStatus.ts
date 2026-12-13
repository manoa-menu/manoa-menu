import { getHstDateTime } from '@/lib/ccMenuParsing';
import { parseOpenChipStatus } from '@/lib/openChipStatus';
import { isCurrentlyOpenStatus } from '@/lib/openHoursStatus';
import {
  hoursForWeekday,
  parseSdxOpeningHours,
  selectSpecialHoursForToday,
  timeRangeBounds,
  timeRangeContains,
  type SdxHourEntry,
  type SdxSpecialHours,
} from '@/lib/sdxSpecialHours';

export interface LocationHoursResult {
  hours: 'Open' | 'Closed';
  specialHours: SdxSpecialHours | null;
  /** True when today has no open interval, rather than a gap between meals. */
  closedAllDay: boolean;
}

export function openStatusFromEntries(
  entries: SdxHourEntry[],
  minutes: number,
): { open: boolean; closedAllDay: boolean } {
  if (entries.some((entry) => entry.allDay && !entry.closed)) {
    return { open: true, closedAllDay: false };
  }
  const timed = entries.filter((entry) => (
    !entry.closed && entry.timeRange && timeRangeBounds(entry.timeRange)
  ));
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
