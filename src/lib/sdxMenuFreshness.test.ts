import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FilteredSodexoMeal } from '@/types/menuTypes';
import {
  applyLiveSdxMenu,
  chooseStoredSdxRows,
  loadFreshSdxMenu,
  SDX_LIVE_CHECK_BACKOFF_MS,
  sdxLocationServesDay,
  sdxFutureMenuPlan,
  sdxLiveCheckDue,
  sdxMealsEqual,
  sdxMenuDateNeedsLiveFetch,
  sdxMenuNextCheckAt,
} from './sdxMenuFreshness';

const TODAY = '2026-11-16';

function menu(
  meals: Array<[meal: string, group: string, items: string[]]>,
): FilteredSodexoMeal[] {
  const byMeal = new Map<string, FilteredSodexoMeal>();
  meals.forEach(([mealName, groupName, items]) => {
    let meal = byMeal.get(mealName);
    if (!meal) {
      meal = { name: mealName, groups: [] };
      byMeal.set(mealName, meal);
    }
    meal.groups.push({
      name: groupName,
      items: items.map((formalName) => ({
        formalName,
        description: '',
        course: null,
        meal: mealName,
        isVegan: false,
        isVegetarian: false,
      })),
    });
  });
  return [...byMeal.values()];
}

const haleAlohaStored = menu([
  ['Dinner', 'Bliss', ['Two Butter Sugar Cookies', 'Biscuit Bismarks']],
  ['Dinner', 'Mix', ['Quick Kimchi', 'Sesame Green Bean Salad']],
]);

const haleAlohaLive = menu([
  ['Dinner', 'Bliss', [
    'Two Chocolate Chip Cookies',
    'Chocolate Pudding',
    'Strawberry Shortcake Sweet Shot',
  ]],
  ['Dinner', 'Mix', ['Italian Cucumber Salad', 'Sesame Green Bean Salad']],
]);

const gatewayStored = menu([['Lunch', 'Simple Servings', ['Steamed Green Beans']]]);
const gatewayLive = menu([['Lunch', 'Simple Servings', ['Steamed Corn']]]);

describe('sdxMenuDateNeedsLiveFetch', () => {
  it('refetches today and the rest of the week', () => {
    assert.equal(sdxMenuDateNeedsLiveFetch('2026-11-16', TODAY), true);
    assert.equal(sdxMenuDateNeedsLiveFetch('2026-11-21', TODAY), true);
  });

  it('keeps days that have already passed', () => {
    assert.equal(sdxMenuDateNeedsLiveFetch('2026-11-15', TODAY), false);
  });

  it('refetches when the date is not a calendar day', () => {
    assert.equal(sdxMenuDateNeedsLiveFetch('yesterday', TODAY), true);
  });
});

describe('applyLiveSdxMenu', () => {
  it('replaces Hale Aloha when Sodexo changes Bliss and Mix', () => {
    const decision = applyLiveSdxMenu(haleAlohaStored, haleAlohaLive);
    assert.equal(decision.write, true);
    assert.equal(decision.dropTranslations, true);
    assert.deepEqual(
      decision.meals[0].groups[0].items.map((item) => item.formalName),
      [
        'Two Chocolate Chip Cookies',
        'Chocolate Pudding',
        'Strawberry Shortcake Sweet Shot',
      ],
    );
    assert.deepEqual(
      decision.meals[0].groups[1].items.map((item) => item.formalName),
      ['Italian Cucumber Salad', 'Sesame Green Bean Salad'],
    );
  });

  it('replaces Gateway when Simple Servings swaps a side', () => {
    const decision = applyLiveSdxMenu(gatewayStored, gatewayLive);
    assert.equal(decision.write, true);
    assert.equal(decision.dropTranslations, true);
    assert.equal(decision.meals[0].groups[0].items[0].formalName, 'Steamed Corn');
  });

  it('does not write when the live menu matches the stored menu', () => {
    const decision = applyLiveSdxMenu(gatewayLive, gatewayLive);
    assert.equal(decision.write, false);
    assert.equal(decision.dropTranslations, false);
    assert.equal(sdxMealsEqual(gatewayLive, gatewayLive), true);
  });

  it('ignores translated english names when comparing dishes', () => {
    const stored = gatewayLive;
    const live = structuredClone(gatewayLive);
    live[0].groups[0].items[0].englishName = 'Steamed Corn';
    assert.equal(sdxMealsEqual(stored, live), true);
  });

  it('treats a description change as a menu edit', () => {
    const live = structuredClone(gatewayLive);
    live[0].groups[0].items[0].description = 'Served with butter';
    assert.equal(applyLiveSdxMenu(gatewayLive, live).write, true);
  });

  it('keeps the stored menu when Sodexo returns no dishes', () => {
    const decision = applyLiveSdxMenu(haleAlohaStored, []);
    assert.equal(decision.write, false);
    assert.equal(decision.meals, haleAlohaStored);
  });

  it('stores the first copy without dropping translations', () => {
    const decision = applyLiveSdxMenu([], gatewayLive);
    assert.equal(decision.write, true);
    assert.equal(decision.dropTranslations, false);
  });
});

const MORNING_HST = new Date('2026-11-16T18:00:00.000Z');

describe('chooseStoredSdxRows', () => {
  it('keeps the newest menu that has dishes and drops empty rows', () => {
    const choice = chooseStoredSdxRows([
      { id: 1, menu: [] },
      { id: 4, menu: gatewayStored },
      { id: 2, menu: gatewayLive },
    ]);
    assert.equal(choice.chosen?.id, 4);
    assert.deepEqual(choice.deleteIds, [1]);
  });

  it('drops every row when none of them contain dishes', () => {
    const choice = chooseStoredSdxRows([
      { id: 3, menu: [] },
      { id: 8, menu: { error: true } },
    ]);
    assert.equal(choice.chosen, null);
    assert.deepEqual(choice.deleteIds, [3, 8]);
  });
});

describe('sdxFutureMenuPlan', () => {
  const stored = { meals: gatewayLive, liveCheckAfter: null as Date | null };

  it('renders a later day from storage and refreshes it after the response', () => {
    assert.equal(
      sdxFutureMenuPlan('2026-11-17', TODAY, stored, MORNING_HST),
      'refresh-later',
    );
  });

  it('uses a later day as-is while its check time is still ahead', () => {
    assert.equal(
      sdxFutureMenuPlan('2026-11-17', TODAY, {
        meals: gatewayLive,
        liveCheckAfter: new Date('2026-11-16T19:00:00.000Z'),
      }, MORNING_HST),
      'use-stored',
    );
  });

  it('fetches today, past days, and a later day that has no dishes yet', () => {
    assert.equal(sdxFutureMenuPlan(TODAY, TODAY, stored, MORNING_HST), 'fetch-now');
    assert.equal(sdxFutureMenuPlan('2026-11-15', TODAY, stored, MORNING_HST), 'fetch-now');
    assert.equal(
      sdxFutureMenuPlan('2026-11-17', TODAY, { meals: [], liveCheckAfter: null }, MORNING_HST),
      'fetch-now',
    );
  });
});

describe('sdxMenuNextCheckAt', () => {
  it('checks each hour from 6:00 through 16:00 HST, then waits until 6:00', () => {
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-16T15:30:00.000Z')).toISOString(), '2026-11-16T16:00:00.000Z');
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-16T16:00:00.000Z')).toISOString(), '2026-11-16T17:00:00.000Z');
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-16T18:00:00.000Z')).toISOString(), '2026-11-16T19:00:00.000Z');
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-17T01:00:00.000Z')).toISOString(), '2026-11-17T02:00:00.000Z');
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-17T02:00:00.000Z')).toISOString(), '2026-11-17T16:00:00.000Z');
    assert.equal(sdxMenuNextCheckAt(new Date('2026-11-17T09:59:00.000Z')).toISOString(), '2026-11-17T16:00:00.000Z');
  });

  it('is due only when the saved time has arrived', () => {
    const until = new Date('2026-11-16T20:00:00.000Z');
    assert.equal(sdxLiveCheckDue(until, new Date('2026-11-16T19:59:00.000Z')), false);
    assert.equal(sdxLiveCheckDue(until, until), true);
    assert.equal(sdxLiveCheckDue(null, until), true);
  });
});

describe('loadFreshSdxMenu', () => {
  function harness(options: {
    day: string;
    cached?: FilteredSodexoMeal[];
    live?: FilteredSodexoMeal[];
    liveError?: boolean;
    clearError?: boolean;
    writeError?: boolean;
    liveCheckAfter?: Date | null;
    now?: Date;
    checkKey?: string;
    serviceDay?: boolean;
  }) {
    const calls: string[] = [];
    const written: FilteredSodexoMeal[][] = [];
    const remembered: Date[] = [];
    const promise = loadFreshSdxMenu({
      day: options.day,
      today: TODAY,
      now: options.now ?? MORNING_HST,
      checkKey: options.checkKey,
      serviceDay: options.serviceDay,
      readCached: async () => ({
        meals: options.cached ?? [],
        liveCheckAfter: options.liveCheckAfter ?? null,
      }),
      fetchLive: async () => {
        calls.push('fetch');
        if (options.liveError) throw new Error('upstream down');
        return options.live ?? [];
      },
      writeEnglish: async (meals) => {
        calls.push('write');
        if (options.writeError) throw new Error('db down');
        written.push(meals);
      },
      clearTranslations: async () => {
        calls.push('clear');
        if (options.clearError) throw new Error('db down');
      },
      rememberCheck: async (until) => {
        calls.push('remember');
        remembered.push(until);
      },
    });
    return { calls, written, remembered, promise };
  }

  it('does not call Sodexo for a past day that is already stored', async () => {
    const { calls, promise } = harness({
      day: '2026-11-15',
      cached: gatewayStored,
      live: gatewayLive,
    });
    const result = await promise;
    assert.deepEqual(calls, []);
    assert.equal(result.translationsCleared, false);
    assert.equal(result.meals[0].groups[0].items[0].formalName, 'Steamed Green Beans');
  });

  it('fetches a past day that has no stored menu', async () => {
    const { calls, written, promise } = harness({
      day: '2026-11-15',
      live: gatewayLive,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'write', 'remember']);
    assert.equal(written.length, 1);
    assert.equal(result.translationsCleared, false);
  });

  it('writes today when Hale Aloha dishes change and clears translations', async () => {
    const { calls, written, promise } = harness({
      day: TODAY,
      cached: haleAlohaStored,
      live: haleAlohaLive,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'clear', 'write', 'remember']);
    assert.equal(result.translationsCleared, true);
    assert.equal(
      written[0][0].groups[0].items[0].formalName,
      'Two Chocolate Chip Cookies',
    );
  });

  it('leaves the dishes alone when today still matches Sodexo and waits until 9:00 HST', async () => {
    const { calls, remembered, promise } = harness({
      day: TODAY,
      cached: gatewayLive,
      live: gatewayLive,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'remember']);
    assert.equal(result.translationsCleared, false);
    assert.equal(result.meals, gatewayLive);
    assert.equal(remembered[0].toISOString(), '2026-11-16T19:00:00.000Z');
  });

  it('does not call Sodexo again before the saved check time', async () => {
    const { calls, promise } = harness({
      day: TODAY,
      cached: gatewayStored,
      live: gatewayLive,
      now: new Date('2026-11-16T19:00:00.000Z'),
      liveCheckAfter: new Date('2026-11-17T02:00:00.000Z'),
    });
    const result = await promise;
    assert.deepEqual(calls, []);
    assert.equal(result.meals, gatewayStored);
  });

  it('serves the stored menu when Sodexo cannot be reached and waits 15 minutes', async () => {
    const { calls, remembered, promise } = harness({
      day: '2026-11-17',
      cached: gatewayStored,
      liveError: true,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'remember']);
    assert.equal(result.meals, gatewayStored);
    assert.equal(result.translationsCleared, false);
    assert.equal(
      remembered[0].getTime() - MORNING_HST.getTime(),
      SDX_LIVE_CHECK_BACKOFF_MS,
    );
  });

  it('keeps a non-service empty day empty until the next hourly check', async () => {
    const key = 'confirmed-empty-weekend';
    const first = harness({
      day: '2026-11-29',
      live: [],
      checkKey: key,
      serviceDay: false,
      now: MORNING_HST,
    });
    const empty = await first.promise;
    assert.deepEqual(empty.meals, []);
    assert.deepEqual(first.calls, ['fetch', 'remember']);
    assert.equal(first.remembered[0].toISOString(), sdxMenuNextCheckAt(MORNING_HST).toISOString());

    const second = harness({
      day: '2026-11-29',
      live: [],
      checkKey: key,
      serviceDay: false,
      now: new Date(MORNING_HST.getTime() + 20 * 60 * 1000),
    });
    const again = await second.promise;
    assert.deepEqual(again.meals, []);
    assert.deepEqual(second.calls, []);
  });

  it('retries a service-day blank reply after 15 minutes', async () => {
    const key = 'service-day-blank';
    const first = harness({
      day: TODAY,
      live: [],
      checkKey: key,
      serviceDay: true,
      now: MORNING_HST,
    });
    assert.deepEqual((await first.promise).meals, []);
    assert.equal(
      first.remembered[0].getTime() - MORNING_HST.getTime(),
      SDX_LIVE_CHECK_BACKOFF_MS,
    );

    const duringBackoff = harness({
      day: TODAY,
      live: [],
      checkKey: key,
      serviceDay: true,
      now: new Date(MORNING_HST.getTime() + 5 * 60 * 1000),
    });
    assert.deepEqual((await duringBackoff.promise).meals, []);
    assert.deepEqual(duringBackoff.calls, []);

    const afterBackoff = harness({
      day: TODAY,
      live: [],
      checkKey: key,
      serviceDay: true,
      now: new Date(MORNING_HST.getTime() + SDX_LIVE_CHECK_BACKOFF_MS),
    });
    assert.deepEqual((await afterBackoff.promise).meals, []);
    assert.deepEqual(afterBackoff.calls, ['fetch', 'remember']);
  });

  it('treats Hale Aloha weekends as service days and Gateway weekends as closed', () => {
    assert.equal(sdxLocationServesDay('ha', '2026-12-12'), true);
    assert.equal(sdxLocationServesDay('ha', '2026-12-13'), true);
    assert.equal(sdxLocationServesDay('gw', '2026-12-12'), false);
    assert.equal(sdxLocationServesDay('gw', '2026-12-13'), false);
    assert.equal(sdxLocationServesDay('gw', '2026-12-11'), true);
  });

  it('fails a day with no stored menu when Sodexo cannot be reached', async () => {
    const { promise } = harness({ day: TODAY, liveError: true });
    await assert.rejects(promise, /Live menu unavailable/);
  });

  it('does not call Sodexo again after that failure until the backoff ends', async () => {
    const key = 'failed-with-nothing-stored';
    const first = harness({ day: TODAY, liveError: true, checkKey: key });
    await assert.rejects(first.promise, /Live menu unavailable/);
    assert.deepEqual(first.calls, ['fetch', 'remember']);
    const second = harness({ day: TODAY, liveError: true, checkKey: key });
    await assert.rejects(second.promise, /Live menu unavailable/);
    assert.deepEqual(second.calls, []);
  });

  it('keeps an unchanged menu in this process when the database check time was not saved', async () => {
    const key = 'saved-only-in-memory';
    const first = harness({
      day: TODAY,
      cached: gatewayLive,
      live: gatewayLive,
      checkKey: key,
    });
    await first.promise;
    const second = harness({
      day: TODAY,
      cached: gatewayLive,
      live: gatewayLive,
      checkKey: key,
    });
    const result = await second.promise;
    assert.deepEqual(second.calls, []);
    assert.equal(result.meals, gatewayLive);
  });

  it('keeps stored dishes when the live menu is empty', async () => {
    const { calls, remembered, promise } = harness({
      day: TODAY,
      cached: haleAlohaStored,
      live: [],
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'remember']);
    assert.equal(result.meals, haleAlohaStored);
    assert.equal(
      remembered[0].getTime() - MORNING_HST.getTime(),
      SDX_LIVE_CHECK_BACKOFF_MS,
    );
  });

  it('clears translations when the stored English menu cannot be read', async () => {
    const calls: string[] = [];
    const result = await loadFreshSdxMenu({
      day: TODAY,
      today: TODAY,
      readCached: async () => {
        throw new Error('db down');
      },
      fetchLive: async () => gatewayLive,
      writeEnglish: async () => {
        calls.push('write');
      },
      clearTranslations: async () => {
        calls.push('clear');
      },
      rememberCheck: async () => {
        calls.push('remember');
      },
      now: MORNING_HST,
    });
    assert.deepEqual(calls, ['clear', 'write', 'remember']);
    assert.equal(result.translationsCleared, true);
    assert.equal(result.meals[0].groups[0].items[0].formalName, 'Steamed Corn');
  });

  it('does not replace English when translated copies cannot be dropped', async () => {
    const { calls, written, promise } = harness({
      day: TODAY,
      cached: gatewayStored,
      live: gatewayLive,
      clearError: true,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'clear', 'remember']);
    assert.equal(written.length, 0);
    assert.equal(result.translationsCleared, true);
    assert.equal(result.meals[0].groups[0].items[0].formalName, 'Steamed Corn');
  });

  it('still serves the live menu when the English write fails after a clear', async () => {
    const { calls, promise } = harness({
      day: TODAY,
      cached: gatewayStored,
      live: gatewayLive,
      writeError: true,
    });
    const result = await promise;
    assert.deepEqual(calls, ['fetch', 'clear', 'write', 'remember']);
    assert.equal(result.translationsCleared, true);
    assert.equal(result.meals[0].groups[0].items[0].formalName, 'Steamed Corn');
  });
});
