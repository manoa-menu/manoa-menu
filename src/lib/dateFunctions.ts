import { formatDateParts, getTodayInHST } from '@/lib/ccMenuParsing';

/** Calendar YYYY-MM-DD → UTC noon Date (stable weekday math, no local TZ shift). */
const utcNoonFromIsoDate = (isoDate: string): Date => {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
};

const formatUtcDate = (date: Date): string => {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export const getCurrentWeekOf = (now = new Date()): string => getCurrentWeekDates(now)[0];

export const getNextWeekOf = (now = new Date()): string => {
  const sunday = utcNoonFromIsoDate(getCurrentWeekDates(now)[0]);
  sunday.setUTCDate(sunday.getUTCDate() + 7);
  return formatUtcDate(sunday);
};

export const getCurrentDayOf = (now = new Date()): string => formatDateParts(getTodayInHST(now));

export const getCurrentWeekDates = (now = new Date()): string[] => {
  const todayIso = getCurrentDayOf(now);
  const today = utcNoonFromIsoDate(todayIso);
  const dayOfWeek = today.getUTCDay();

  const weekDates: string[] = [];
  for (let i = 0; i < 7; i++) {
    const currentDay = new Date(today);
    currentDay.setUTCDate(today.getUTCDate() - dayOfWeek + i);
    weekDates.push(formatUtcDate(currentDay));
  }
  return weekDates;
};

export const getSevenDayDate = (): string => (getCurrentWeekDates()[6]);
