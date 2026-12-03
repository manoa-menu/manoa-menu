import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { mergeSdxTranslations } from './sdxTranslation';
import { cachedTranslationMapFromRows, hashSdxSource } from './sdxTranslationCache';
import { lookupTranslation } from './translationSource';
import { parseTranslationCachePurgeScope, purgeTranslationCache } from './translationCachePurge';
import type { DayMenu, FilteredSodexoMeal } from '../types/menuTypes';

const valid = {
  weekOf: '2026-09-06',
  locations: ['GW'],
  languages: ['Japanese'],
};

describe('parseTranslationCachePurgeScope', () => {
  it('accepts English along with translated languages', () => {
    const scope = parseTranslationCachePurgeScope({
      ...valid,
      languages: ['English', 'Japanese', 'English'],
    });
    assert.deepEqual(scope?.languages, ['English', 'Japanese']);
  });

  it('accepts English by itself', () => {
    const scope = parseTranslationCachePurgeScope({
      ...valid,
      languages: ['English'],
    });
    assert.equal(scope?.weekOf, '2026-09-06');
    assert.deepEqual(scope?.languages, ['English']);
  });

  it('rejects unknown languages and empty selections', () => {
    assert.equal(parseTranslationCachePurgeScope({
      ...valid,
      languages: ['Spanish'],
    }), null);
    assert.equal(parseTranslationCachePurgeScope({
      ...valid,
      languages: [],
    }), null);
  });
});

type MenuRow = {
  id: number;
  language: string;
  date?: string;
  weekOf?: string;
  menu: unknown;
};

type StringRow = {
  language: string;
  sourceText: string;
  translatedText: string;
  sourceHash: string;
  isCorrected: boolean;
};

type InFilter = { in?: string[] };

function includesFilter(filter: InFilter | undefined, value: string | undefined): boolean {
  return Boolean(filter?.in && value != null && filter.in.includes(value));
}

function sdxMenu(names: string[]): FilteredSodexoMeal[] {
  return [{
    name: 'Lunch',
    groups: [{
      name: 'Entrees',
      items: names.map((formalName) => ({
        course: null,
        meal: 'LUNCH',
        formalName,
        description: formalName,
        isVegan: false,
        isVegetarian: false,
      })),
    }],
  }];
}

function ccMenu(plateLunch: string[]): DayMenu[] {
  return [{
    name: 'Monday',
    plateLunch,
    grabAndGo: [],
    specialMessage: '',
  }];
}

function stringRow(
  language: string,
  sourceText: string,
  translatedText: string,
  isCorrected: boolean,
): StringRow {
  return {
    language,
    sourceText,
    translatedText,
    sourceHash: hashSdxSource(sourceText),
    isCorrected,
  };
}

function createPurgeDb(state: {
  gateway: MenuRow[];
  haleAloha: MenuRow[];
  campusCenter: MenuRow[];
  strings: StringRow[];
  stringDeletes: Array<Record<string, unknown>>;
}) {
  const matchEnglish = (row: MenuRow, args: unknown) => {
    const where = (args as { where?: {
      language?: string;
      date?: InFilter;
      week_of?: InFilter;
    } }).where ?? {};
    if (where.language && row.language !== where.language) {
      return false;
    }
    if (where.date && !includesFilter(where.date, row.date)) {
      return false;
    }
    if (where.week_of && !includesFilter(where.week_of, row.weekOf)) {
      return false;
    }
    return true;
  };

  const matchMenuDelete = (row: MenuRow, args: unknown) => {
    const where = (args as { where?: {
      language?: InFilter;
      date?: InFilter;
      week_of?: InFilter;
    } }).where ?? {};
    if (where.language && !includesFilter(where.language, row.language)) {
      return false;
    }
    if (where.date && !includesFilter(where.date, row.date)) {
      return false;
    }
    if (where.week_of && !includesFilter(where.week_of, row.weekOf)) {
      return false;
    }
    return true;
  };

  const deleteMenus = (rows: MenuRow[], args: unknown) => {
    const before = rows.length;
    const remaining = rows.filter((row) => !matchMenuDelete(row, args));
    rows.splice(0, rows.length, ...remaining);
    return { count: before - remaining.length };
  };

  return {
    gatewayMenus: {
      findMany: async (args: unknown) => state.gateway.filter((row) => matchEnglish(row, args)),
      deleteMany: async (args: unknown) => deleteMenus(state.gateway, args),
    },
    haleAlohaMenus: {
      findMany: async (args: unknown) => state.haleAloha.filter((row) => matchEnglish(row, args)),
      deleteMany: async (args: unknown) => deleteMenus(state.haleAloha, args),
    },
    campusCenterMenus: {
      findMany: async (args: unknown) => state.campusCenter.filter((row) => matchEnglish(row, args)),
      deleteMany: async (args: unknown) => deleteMenus(state.campusCenter, args),
    },
    sdxStringTranslation: {
      deleteMany: async (args: unknown) => {
        const where = (args as { where?: Record<string, unknown> }).where ?? {};
        state.stringDeletes.push(where);
        const language = where.language as InFilter | undefined;
        const sourceHash = where.sourceHash as InFilter | undefined;
        const corrected = where.isCorrected as boolean | undefined;
        const before = state.strings.length;
        state.strings = state.strings.filter((row) => {
          const languageMatch = !language?.in || language.in.includes(row.language);
          const hashMatch = !sourceHash?.in || sourceHash.in.includes(row.sourceHash);
          const correctedMatch = corrected === undefined || row.isCorrected === corrected;
          return !(languageMatch && hashMatch && correctedMatch);
        });
        return { count: before - state.strings.length };
      },
    },
    $transaction: async (operations: Array<Promise<{ count: number }>>) => Promise.all(operations),
  };
}

describe('purgeTranslationCache', () => {
  it('keeps a shared human correction and reuses it when another week is rebuilt', async () => {
    const state = {
      gateway: [
        {
          id: 1,
          language: 'English',
          date: '2026-09-07',
          menu: sdxMenu(['Chicken Bowl', 'Garlic Chicken', 'White Rice']),
        },
        { id: 2, language: 'Japanese', date: '2026-09-07', menu: sdxMenu(['鶏ボウル']) },
      ],
      haleAloha: [
        {
          id: 4,
          language: 'English',
          date: '2026-09-08',
          menu: sdxMenu(['Chicken Bowl', 'White Rice']),
        },
        { id: 5, language: 'Japanese', date: '2026-09-08', menu: sdxMenu(['鶏ボウル']) },
        {
          id: 6,
          language: 'English',
          date: '2026-09-15',
          menu: sdxMenu(['Chicken Bowl', 'Tofu Plate']),
        },
        { id: 7, language: 'Japanese', date: '2026-09-15', menu: sdxMenu(['鶏ボウル', '豆腐']) },
      ],
      campusCenter: [
        { id: 8, language: 'English', weekOf: '2026-09-06', menu: ccMenu(['Chicken Bowl']) },
        { id: 9, language: 'Japanese', weekOf: '2026-09-06', menu: ccMenu(['鶏ボウル']) },
        { id: 10, language: 'Japanese', weekOf: '2026-09-20', menu: ccMenu(['鶏ボウル']) },
      ],
      strings: [
        stringRow('Japanese', 'Chicken Bowl', '鶏丼', true),
        stringRow('Japanese', 'Garlic Chicken', 'ガーリックチキン', false),
        stringRow('Japanese', 'White Rice', '白米', false),
        stringRow('Japanese', 'Tofu Plate', '豆腐', false),
        stringRow('Korean', 'Chicken Bowl', '치킨볼', false),
      ],
      stringDeletes: [] as Array<Record<string, unknown>>,
    };
    const db = createPurgeDb(state);

    const result = await purgeTranslationCache({
      weekOf: '2026-09-06',
      locations: ['GW', 'HA', 'CC'],
      languages: ['Japanese'],
    }, db);

    assert.equal(result.deletedMenuRows, 3);
    assert.equal(result.deletedStringRows, 2);
    assert.equal(result.matchedEnglishStrings, 5);
    assert.equal(state.stringDeletes.length, 1);
    assert.equal(state.stringDeletes[0].isCorrected, false);
    assert.deepEqual(state.gateway.map((row) => row.id), [1]);
    assert.deepEqual(state.haleAloha.map((row) => row.id), [4, 6, 7]);
    assert.deepEqual(state.campusCenter.map((row) => row.id), [8, 10]);
    assert.deepEqual(
      state.strings.map((row) => `${row.language}:${row.sourceText}:${row.translatedText}`),
      [
        'Japanese:Chicken Bowl:鶏丼',
        'Japanese:Tofu Plate:豆腐',
        'Korean:Chicken Bowl:치킨볼',
      ],
    );

    const japaneseRows = state.strings.filter((row) => row.language === 'Japanese');
    const laterWeek = ['Chicken Bowl', 'Tofu Plate'];
    const reused = cachedTranslationMapFromRows(japaneseRows, laterWeek);
    assert.equal(lookupTranslation(reused, 'Chicken Bowl'), '鶏丼');
    assert.deepEqual(mergeSdxTranslations(laterWeek, reused, [], []), ['鶏丼', '豆腐']);

    const purgedWeek = ['Chicken Bowl', 'Garlic Chicken', 'White Rice'];
    const afterPurge = cachedTranslationMapFromRows(japaneseRows, purgedWeek);
    const missing = purgedWeek.filter((source) => !lookupTranslation(afterPurge, source)?.trim());
    assert.deepEqual(missing, ['Garlic Chicken', 'White Rice']);
    assert.equal(lookupTranslation(afterPurge, 'Chicken Bowl'), '鶏丼');
  });

  it('still removes selected menu rows when only English is purged', async () => {
    const state = {
      gateway: [
        { id: 1, language: 'English', date: '2026-09-07', menu: sdxMenu(['Chicken Bowl']) },
        { id: 2, language: 'Japanese', date: '2026-09-07', menu: sdxMenu(['鶏丼']) },
      ],
      haleAloha: [
        { id: 3, language: 'English', date: '2026-09-07', menu: sdxMenu(['Chicken Bowl']) },
      ],
      campusCenter: [],
      strings: [stringRow('Japanese', 'Chicken Bowl', '鶏丼', true)],
      stringDeletes: [] as Array<Record<string, unknown>>,
    };

    const result = await purgeTranslationCache({
      weekOf: '2026-09-06',
      locations: ['GW'],
      languages: ['English'],
    }, createPurgeDb(state));

    assert.equal(result.deletedMenuRows, 1);
    assert.equal(result.deletedStringRows, 0);
    assert.deepEqual(state.stringDeletes, []);
    assert.equal(state.strings[0].translatedText, '鶏丼');
    assert.deepEqual(state.gateway.map((row) => row.id), [2]);
    assert.deepEqual(state.haleAloha.map((row) => row.id), [3]);
  });
});
