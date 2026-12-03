import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getCurrentWeekOf } from './dateFunctions';
import { persistTranslationToStoredMenus } from './sdxTranslationCache';
import { shiftIsoDate } from './translationOccurrences';
import type { DayMenu, FilteredSodexoMeal } from '../types/menuTypes';

type SdxRow = {
  id: number;
  language: string;
  date: string;
  menu: unknown;
};

type CcRow = {
  id: number;
  language: string;
  week_of: string;
  menu: unknown;
};

type Query = {
  where?: {
    language?: string;
    date?: { gte?: string };
    week_of?: { gte?: string };
  };
};

function sdxMenu(name: string, formalName: string): FilteredSodexoMeal[] {
  return [{
    name,
    groups: [{
      name: 'Entrees',
      items: [{
        course: null,
        meal: 'LUNCH',
        formalName,
        description: formalName,
        isVegan: false,
        isVegetarian: false,
      }],
    }],
  }];
}

function ccMenu(name: string, plateLunch: string[]): DayMenu[] {
  return [{
    name,
    plateLunch,
    grabAndGo: [],
    specialMessage: '',
  }];
}

function matchesDate(value: string, gte: string | undefined): boolean {
  return gte == null || value >= gte;
}

describe('persistTranslationToStoredMenus', () => {
  it('logs a failed menu update without treating the other menus as unchanged', async () => {
    const weekOf = getCurrentWeekOf();
    const date = shiftIsoDate(weekOf, 1);
    const laterWeek = shiftIsoDate(weekOf, 7);
    const updates: Array<{ location: string; id: number; menu: unknown }> = [];
    const gateway: SdxRow[] = [
      { id: 1, language: 'English', date, menu: sdxMenu('Lunch', 'Chicken Bowl') },
      { id: 2, language: 'Japanese', date, menu: sdxMenu('昼食', '鶏ボウル') },
    ];
    const campusCenter: CcRow[] = [
      { id: 3, language: 'English', week_of: weekOf, menu: ccMenu('Monday', ['Chicken Bowl']) },
      { id: 4, language: 'Japanese', week_of: weekOf, menu: ccMenu('月曜日', ['鶏ボウル']) },
      { id: 5, language: 'English', week_of: laterWeek, menu: ccMenu('Monday', ['Chicken Bowl']) },
      { id: 6, language: 'Japanese', week_of: laterWeek, menu: ccMenu('月曜日', ['鶏ボウル']) },
    ];
    const logs: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args);
    };

    const filterSdx = (rows: SdxRow[], args: unknown) => {
      const where = (args as Query).where ?? {};
      return rows.filter((row) => (
        row.language === where.language
        && matchesDate(row.date, where.date?.gte)
      ));
    };
    const filterCc = (args: unknown) => {
      const where = (args as Query).where ?? {};
      return campusCenter.filter((row) => (
        row.language === where.language
        && matchesDate(row.week_of, where.week_of?.gte)
      ));
    };

    try {
      const result = await persistTranslationToStoredMenus(
        'Japanese',
        'Chicken Bowl',
        '鶏丼',
        {
          gatewayMenus: {
            findMany: async (args: unknown) => filterSdx(gateway, args),
            update: async (args) => {
              updates.push({ location: 'GW', id: args.where.id, menu: args.data.menu });
              return {};
            },
          },
          haleAlohaMenus: {
            findMany: async () => [],
            update: async () => {
              throw new Error('Hale Aloha should not be updated');
            },
          },
          campusCenterMenus: {
            findMany: async (args: unknown) => filterCc(args),
            update: async (args) => {
              if (args.where.id === 6) {
                throw new Error('update failed password=secret');
              }
              updates.push({ location: 'CC', id: args.where.id, menu: args.data.menu });
              return {};
            },
          },
        },
      );

      assert.deepEqual(result, { updated: 2, failed: 1, lookupFailed: false });
      assert.deepEqual(
        updates.map((update) => `${update.location}:${update.id}`).sort(),
        ['CC:4', 'GW:2'],
      );
      const gatewayMenu = updates.find((update) => update.location === 'GW')?.menu as FilteredSodexoMeal[];
      const campusMenu = updates.find((update) => update.location === 'CC')?.menu as DayMenu[];
      assert.equal(gatewayMenu[0].groups[0].items[0].formalName, '鶏丼');
      assert.equal(campusMenu[0].plateLunch[0], '鶏丼');
    } finally {
      console.error = original;
    }

    const failureLog = logs.find((entry) => String(entry[0]).includes('id=6'));
    assert.ok(failureLog);
    assert.match(String(failureLog[0]), /stored CC menu id=6/);
    assert.match(String(failureLog[1]), /password=secret/);
    const summary = logs.map((entry) => String(entry[0])).find((line) => line.includes('were not updated'));
    assert.ok(summary);
    assert.match(summary, /1 stored menu\(s\) were not updated \(2 updated\)/);
    assert.doesNotMatch(summary, /every menu/i);
  });

  it('logs a lookup failure and does not claim that menus were updated', async () => {
    const logs: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args);
    };
    try {
      const result = await persistTranslationToStoredMenus(
        'Japanese',
        'Chicken Bowl',
        '鶏丼',
        {
          gatewayMenus: {
            findMany: async () => {
              throw new Error('stored menu read failed password=secret');
            },
            update: async () => {
              throw new Error('should not update');
            },
          },
          haleAlohaMenus: {
            findMany: async () => [],
            update: async () => ({}),
          },
          campusCenterMenus: {
            findMany: async () => [],
            update: async () => ({}),
          },
        },
      );
      assert.deepEqual(result, { updated: 0, failed: 0, lookupFailed: true });
    } finally {
      console.error = original;
    }

    assert.match(String(logs[0][0]), /could not be read and were not updated/);
    assert.match(String(logs[0][1]), /password=secret/);
    assert.equal(logs.some((entry) => String(entry[0]).includes('updated (')), false);
  });
});
