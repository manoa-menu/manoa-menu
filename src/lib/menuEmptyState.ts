import { sdxDayHasVisibleMeals } from '@/lib/sdxSpecialHours';

export type EmptyDayKind = 'closed' | 'no-menu';

type EmptyMenuDay = {
  date: string;
  meals?: {
    groups?: {
      name?: string | null;
      items?: { formalName?: string | null }[] | null;
    }[] | null;
  }[] | null;
};

const COPY: Record<string, Record<EmptyDayKind, string>> = {
  English: { closed: 'Closed today', 'no-menu': 'No menu today' },
  Japanese: { closed: '本日休業', 'no-menu': '本日のメニューはありません' },
  Korean: { closed: '오늘 휴무', 'no-menu': '오늘 메뉴 없음' },
  Chinese: { closed: '今日休息', 'no-menu': '今日无菜单' },
};

export function emptyDayHeading(kind: EmptyDayKind, language: string): string {
  return (COPY[language] ?? COPY.English)[kind];
}

/**
 * Blank week, or a week that includes today with nothing to show.
 * Other days in the week stay visible; a week that simply doesn't include today does not.
 */
export function sdxTodayEmptyKind(
  week: EmptyMenuDay[] | null | undefined,
  todayIso: string,
  closedAllDay: boolean,
): EmptyDayKind | null {
  if (!week || week.length === 0 || !week.some((day) => sdxDayHasVisibleMeals(day))) {
    return closedAllDay ? 'closed' : 'no-menu';
  }
  const today = week.find((day) => day.date === todayIso);
  if (!today || sdxDayHasVisibleMeals(today)) return null;
  return closedAllDay ? 'closed' : 'no-menu';
}
