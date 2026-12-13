import { sdxDayHasVisibleMeals } from '@/lib/sdxSpecialHours';

export type EmptyDayKind = 'closed' | 'no-menu' | 'unavailable';

type EmptyMenuDay = {
  date: string;
  status?: string;
  meals?: {
    groups?: {
      name?: string | null;
      items?: { formalName?: string | null }[] | null;
    }[] | null;
  }[] | null;
};

const COPY: Record<string, Record<EmptyDayKind, string>> = {
  English: { closed: 'Closed today', 'no-menu': 'No menu today', unavailable: 'Menu Unavailable' },
  Japanese: { closed: '本日休業', 'no-menu': '本日のメニューはありません', unavailable: 'メニュー利用不可' },
  Korean: { closed: '오늘 휴무', 'no-menu': '오늘 메뉴 없음', unavailable: '메뉴 사용 불가' },
  Chinese: { closed: '今日休息', 'no-menu': '今日无菜单', unavailable: '菜单不可用' },
};

export function emptyDayHeading(kind: EmptyDayKind, language: string): string {
  return (COPY[language] ?? COPY.English)[kind];
}

/** A blank Campus Center menu is "Closed today" only when the day itself is closed. */
export function ccMenuFailureKind(closedAllDay: boolean): 'closed' | 'unavailable' {
  return closedAllDay ? 'closed' : 'unavailable';
}

export type CcMenuView = 'closed' | 'menu' | 'pending' | 'unavailable';

/**
 * Closed-all-day stays on the empty state even when the weekly menu has dishes.
 * A menu fetched for a different language is not ready to show.
 */
export function ccMenuView(input: {
  closedAllDay: boolean;
  hasMenuForLanguage: boolean;
  fetching: boolean;
}): CcMenuView {
  if (input.closedAllDay) return 'closed';
  if (input.hasMenuForLanguage) return 'menu';
  if (input.fetching) return 'pending';
  return 'unavailable';
}

function dayIsUnavailable(day: EmptyMenuDay | undefined): boolean {
  return day?.status === 'unavailable';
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
  if (!week || week.length === 0) {
    return closedAllDay ? 'closed' : 'no-menu';
  }
  const today = week.find((day) => day.date === todayIso);
  const failed = dayIsUnavailable(today)
    || (!week.some((day) => sdxDayHasVisibleMeals(day)) && week.some(dayIsUnavailable));
  if (failed) return 'unavailable';
  if (!week.some((day) => sdxDayHasVisibleMeals(day))) {
    return closedAllDay ? 'closed' : 'no-menu';
  }
  if (!today || sdxDayHasVisibleMeals(today)) return null;
  return closedAllDay ? 'closed' : 'no-menu';
}
