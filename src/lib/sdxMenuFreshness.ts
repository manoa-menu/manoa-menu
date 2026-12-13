import type { FilteredSodexoMeal } from '@/types/menuTypes';
import { HST_TIMEZONE } from '@/lib/ccMenuParsing';
import { parseSdxMeals } from '@/lib/sdxMenuSource';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Each hour from 6:00 through 16:00 HST. After 16:00 the next check is 6:00. */
const SDX_CHECK_HOURS_HST = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

type RememberedLiveCheck = {
  until: number;
  /** Sodexo returned no meals. An empty cache during this window is a closed day, not an outage. */
  confirmedEmpty: boolean;
};

const liveCheckMemory = new Map<string, RememberedLiveCheck>();

export const SDX_LIVE_CHECK_BACKOFF_MS = 15 * 60 * 1000;

export type FreshSdxMenu = {
  meals: FilteredSodexoMeal[];
  translationsCleared: boolean;
};

export type StoredSdxMenu = {
  meals: FilteredSodexoMeal[];
  liveCheckAfter: Date | null;
};

export type LiveSdxMenuDecision = {
  meals: FilteredSodexoMeal[];
  write: boolean;
  dropTranslations: boolean;
};

/**
 * Past days stay stored.
 * Today and later days are checked every hour from 6:00 through 16:00 HST.
 * A failed check, or an empty Sodexo reply when dishes are already stored, waits 15 minutes.
 * A confirmed empty reply on a day the location does not serve stays empty until the next
 * hourly check. A scheduled service day retries that empty reply after 15 minutes so a
 * blank Sodexo glitch is not hidden for the rest of the hour.
 */
export function sdxMenuDateNeedsLiveFetch(menuDate: string, today: string): boolean {
  if (!ISO_DATE.test(menuDate) || !ISO_DATE.test(today)) {
    return true;
  }
  return menuDate >= today;
}

function hstParts(now: Date): { year: number; month: number; day: number; hour: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: HST_TIMEZONE,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  const hour = parts.hour === 24 ? 0 : parts.hour;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
  };
}

/** Hawaii is UTC-10 all year, so HST wall time converts by adding 10 hours. */
function utcFromHst(year: number, month: number, day: number, hour: number): Date {
  return new Date(Date.UTC(year, month - 1, day, hour + 10));
}

export function sdxMenuNextCheckAt(now: Date): Date {
  const parts = hstParts(now);
  const endHour = SDX_CHECK_HOURS_HST.find((hour) => parts.hour < hour);
  if (endHour == null) {
    return utcFromHst(parts.year, parts.month, parts.day + 1, SDX_CHECK_HOURS_HST[0]);
  }
  return utcFromHst(parts.year, parts.month, parts.day, endHour);
}

export function sdxLiveCheckBackoffUntil(now: Date): Date {
  return new Date(now.getTime() + SDX_LIVE_CHECK_BACKOFF_MS);
}

export function rememberSdxLiveCheck(
  checkKey: string,
  until: Date,
  confirmedEmpty = false,
): void {
  liveCheckMemory.set(checkKey, { until: until.getTime(), confirmedEmpty });
}

function rememberedLiveCheck(checkKey: string | undefined, now: Date): RememberedLiveCheck | null {
  if (!checkKey) {
    return null;
  }
  const entry = liveCheckMemory.get(checkKey);
  if (!entry) {
    return null;
  }
  if (now.getTime() >= entry.until) {
    liveCheckMemory.delete(checkKey);
    return null;
  }
  return entry;
}

function memoryBlocksCheck(checkKey: string | undefined, now: Date): boolean {
  return rememberedLiveCheck(checkKey, now) != null;
}

export function sdxLiveCheckDue(
  liveCheckAfter: Date | null | undefined,
  now: Date,
  checkKey?: string,
): boolean {
  if (memoryBlocksCheck(checkKey, now)) {
    return false;
  }
  if (!liveCheckAfter) {
    return true;
  }
  return now.getTime() >= liveCheckAfter.getTime();
}

export type FutureMenuPlan = 'use-stored' | 'refresh-later' | 'fetch-now';

/** Later days in the week can render from storage while a refresh runs afterward. */
export function sdxFutureMenuPlan(
  menuDate: string,
  today: string,
  stored: StoredSdxMenu,
  now: Date,
  checkKey?: string,
): FutureMenuPlan {
  if (!(menuDate > today) || stored.meals.length === 0) {
    return 'fetch-now';
  }
  if (sdxLiveCheckDue(stored.liveCheckAfter, now, checkKey)) {
    return 'refresh-later';
  }
  return 'use-stored';
}

export function chooseStoredSdxRows<T extends { id: number; menu: unknown }>(
  rows: T[],
): { chosen: T | null; deleteIds: number[] } {
  const parsed = rows.map((row) => {
    try {
      return { row, count: parseSdxMeals(row.menu).length };
    } catch {
      return { row, count: 0 };
    }
  });
  const chosen = parsed.reduce<{ row: T; count: number } | null>((best, item) => {
    if (item.count === 0) {
      return best;
    }
    if (!best || item.row.id > best.row.id) {
      return item;
    }
    return best;
  }, null);
  const deleteIds = parsed
    .filter((item) => item.count === 0)
    .map((item) => item.row.id);
  return { chosen: chosen?.row ?? null, deleteIds };
}

function comparableSdxMenu(meals: FilteredSodexoMeal[]) {
  return meals.map((meal) => ({
    name: meal.name.trim(),
    groups: meal.groups.map((group) => ({
      name: group.name.trim(),
      items: group.items.map((item) => ({
        formalName: item.formalName.trim(),
        description: item.description.trim(),
        course: item.course,
        meal: item.meal.trim(),
        isVegan: item.isVegan === true,
        isVegetarian: item.isVegetarian === true,
      })),
    })),
  }));
}

export function sdxMealsEqual(
  left: FilteredSodexoMeal[],
  right: FilteredSodexoMeal[],
): boolean {
  return JSON.stringify(comparableSdxMenu(left)) === JSON.stringify(comparableSdxMenu(right));
}

/** Keep a stored menu when Sodexo is unchanged or returns nothing. */
export function applyLiveSdxMenu(
  cached: FilteredSodexoMeal[],
  live: FilteredSodexoMeal[],
): LiveSdxMenuDecision {
  if (live.length === 0 || sdxMealsEqual(cached, live)) {
    return {
      meals: cached.length > 0 ? cached : live,
      write: false,
      dropTranslations: false,
    };
  }
  return {
    meals: live,
    write: true,
    dropTranslations: cached.length > 0,
  };
}

/** Gateway is closed Saturday and Sunday. Hale Aloha serves both weekend days. */
export function sdxLocationServesDay(location: 'gw' | 'ha', isoDate: string): boolean {
  if (location === 'ha') return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return true;
  const weekday = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

export async function loadFreshSdxMenu(input: {
  day: string;
  today: string;
  now?: Date;
  checkKey?: string;
  /** False when this location has no meal service that day. Defaults to a service day. */
  serviceDay?: boolean;
  readCached: () => Promise<StoredSdxMenu>;
  fetchLive: () => Promise<FilteredSodexoMeal[]>;
  writeEnglish: (meals: FilteredSodexoMeal[]) => Promise<void>;
  clearTranslations: () => Promise<void>;
  rememberCheck: (until: Date) => Promise<void>;
}): Promise<FreshSdxMenu> {
  const now = input.now ?? new Date();
  let cached: FilteredSodexoMeal[] = [];
  let liveCheckAfter: Date | null = null;
  let cacheUnreadable = false;
  try {
    const stored = await input.readCached();
    cached = stored.meals;
    liveCheckAfter = stored.liveCheckAfter;
  } catch {
    cacheUnreadable = true;
    console.warn(`[sdx-menu] Stored menu for ${input.day} could not be read; checking Sodexo`);
  }

  if (!cacheUnreadable && cached.length > 0 && !sdxMenuDateNeedsLiveFetch(input.day, input.today)) {
    return { meals: cached, translationsCleared: false };
  }

  if (!cacheUnreadable && !sdxLiveCheckDue(liveCheckAfter, now, input.checkKey)) {
    if (cached.length > 0) {
      return { meals: cached, translationsCleared: false };
    }
    // A successful empty reply is not stored (there is no row to update), so the
    // next request in this process only has the in-memory check. That is a
    // non-service day, not a failed fetch.
    if (rememberedLiveCheck(input.checkKey, now)?.confirmedEmpty) {
      return { meals: [], translationsCleared: false };
    }
    throw new Error(`Live menu unavailable for ${input.day}`);
  }

  const remember = async (until: Date, confirmedEmpty = false) => {
    if (input.checkKey) {
      rememberSdxLiveCheck(input.checkKey, until, confirmedEmpty);
    }
    try {
      await input.rememberCheck(until);
    } catch {
      console.warn(`[sdx-menu] Could not record the Sodexo check for ${input.day}`);
    }
  };

  let live: FilteredSodexoMeal[];
  try {
    live = await input.fetchLive();
  } catch {
    await remember(sdxLiveCheckBackoffUntil(now));
    if (cached.length > 0) {
      console.warn(`[sdx-menu] Live menu unavailable for ${input.day}; serving the stored menu`);
      return { meals: cached, translationsCleared: false };
    }
    throw new Error(`Live menu unavailable for ${input.day}`);
  }

  if (cacheUnreadable && live.length === 0) {
    await remember(sdxLiveCheckBackoffUntil(now));
    throw new Error(`Live menu unavailable for ${input.day}`);
  }

  const decision = applyLiveSdxMenu(cached, live);
  const dropTranslations = decision.dropTranslations || (decision.write && cacheUnreadable);
  if (!decision.write) {
    const emptyReply = live.length === 0 && cached.length > 0;
    const confirmedEmpty = live.length === 0 && cached.length === 0;
    const serviceDay = input.serviceDay !== false;
    if (emptyReply) {
      console.warn(`[sdx-menu] Live menu for ${input.day} was empty; keeping the stored menu`);
    }
    const retrySoon = emptyReply || (confirmedEmpty && serviceDay);
    await remember(
      retrySoon ? sdxLiveCheckBackoffUntil(now) : sdxMenuNextCheckAt(now),
      confirmedEmpty,
    );
    return { meals: decision.meals, translationsCleared: false };
  }

  // Clear translations before replacing English. A failed clear leaves the
  // stored English menu in place so a later check can try again.
  if (dropTranslations) {
    try {
      await input.clearTranslations();
    } catch {
      console.warn(`[sdx-menu] Could not drop translated menus for ${input.day}; will retry`);
      await remember(sdxLiveCheckBackoffUntil(now));
      return { meals: decision.meals, translationsCleared: true };
    }
  }

  try {
    await input.writeEnglish(decision.meals);
  } catch {
    console.warn('[sdx-menu] Cache write failed; serving the fetched menu');
    await remember(sdxLiveCheckBackoffUntil(now));
    return { meals: decision.meals, translationsCleared: dropTranslations };
  }

  await remember(sdxMenuNextCheckAt(now));
  return { meals: decision.meals, translationsCleared: dropTranslations };
}
