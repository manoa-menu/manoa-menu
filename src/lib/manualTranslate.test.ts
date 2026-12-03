import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import jpManualReplace, { applyJapaneseRulesPreservingCorrections } from './manualTranslate';
import type { DayMenu, MenuResponse } from '../types/menuTypes';

const makeDayMenu = (plateLunch: string[], grabAndGo: string[]): DayMenu => ({
  name: 'Monday',
  plateLunch,
  grabAndGo,
  specialMessage: 'Closed for holiday',
});

const makeMenu = (weekOne: DayMenu[], weekTwo: DayMenu[] = []): MenuResponse => ({
  weekOne,
  weekTwo,
});

describe('jpManualReplace', () => {
  it('replaces dish-specific translations', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu(
        [
          'チキンブルスケッタサラダ（ブルスケッタ風味のチキンサラダ）',
          'ブラックビーンシュリンプ（黒豆入りえび炒め）と焼きそば',
          'スイート＆サワーフィッシュ（甘酢味の白身魚）とチャーハン',
        ],
        ['チキンシーザー ベーコンラップ'],
      ),
    ]));

    assert.equal(
      result.weekOne[0].plateLunch[0],
      'チキンブルスケッタサラダ（トマトを使ったブルスケッタ風チキンサラダ）',
    );
    assert.equal(
      result.weekOne[0].plateLunch[1],
      'ブラックビーンシュリンプ（黒豆ソースの中華風えび炒め）',
    );
    assert.equal(result.weekOne[0].plateLunch[2], '甘酢白身魚とチャーハン');
    assert.equal(result.weekOne[0].grabAndGo[0], 'チキンシーザー＆ベーコンラップ');
  });

  it('applies shared substring replacements to plate lunch and grab-and-go', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu(
        ['バリューボウル with chicken', 'ミニまたは丼', 'ミニまたはボウル', 'Turkey with グレービー'],
        ['テイタートッツ side', 'ロード fries', 'ミックスプレート', 'Turkeyクラブ', 'パブラップ'],
      ),
    ]));

    assert.equal(result.weekOne[0].plateLunch[0], 'バリューボウル (ミニボウル) with chicken');
    assert.equal(result.weekOne[0].plateLunch[1], '小盛り');
    assert.equal(result.weekOne[0].plateLunch[2], '小盛り');
    assert.equal(result.weekOne[0].plateLunch[3], 'Turkey with グレービー');
    assert.equal(result.weekOne[0].grabAndGo[0], 'ポテトフライド side');
    assert.equal(result.weekOne[0].grabAndGo[1], 'トッピング盛りだくさん fries');
    assert.equal(result.weekOne[0].grabAndGo[2], 'ミックスプレート (メイン2品を選択)');
    assert.equal(result.weekOne[0].grabAndGo[3], 'Turkeyクラブサンドイッチ');
    assert.equal(result.weekOne[0].grabAndGo[4], 'ラップ');
  });

  it('does not let the generic blackened rule override dish-specific black bean shrimp', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu(
        ['ブラックビーンシュリンプ（黒豆入りえび炒め）と焼きそば'],
        [],
      ),
    ]));

    assert.equal(
      result.weekOne[0].plateLunch[0],
      'ブラックビーンシュリンプ（黒豆ソースの中華風えび炒め）',
    );
    assert.doesNotMatch(result.weekOne[0].plateLunch[0], /味付鶏肉/);
  });

  it('leaves other items containing ブラック unchanged when no rule matches', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu([], ['ブラックニングチキン']),
    ]));

    assert.equal(result.weekOne[0].grabAndGo[0], 'ブラックニングチキン');
  });

  it('sets Japanese day names and preserves special messages', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu(['unchanged item'], []),
      makeDayMenu(['also unchanged'], []),
    ]));

    assert.equal(result.weekOne[0].name, '月曜日');
    assert.equal(result.weekOne[1].name, '火曜日');
    assert.equal(result.weekOne[0].specialMessage, 'Closed for holiday');
  });

  it('processes week two when present and handles missing week two', () => {
    const withWeekTwo = jpManualReplace(makeMenu(
      [makeDayMenu(['ミニまたは丼'], [])],
      [makeDayMenu(['バリューボウル'], [])],
    ));
    const withoutWeekTwo = jpManualReplace({
      weekOne: [makeDayMenu(['unchanged'], [])],
      weekTwo: undefined as unknown as DayMenu[],
    });

    assert.equal(withWeekTwo.weekTwo[0].name, '月曜日');
    assert.equal(withWeekTwo.weekTwo[0].plateLunch[0], 'バリューボウル (ミニボウル)');
    assert.equal(withoutWeekTwo.weekTwo.length, 0);
  });

  it('is idempotent for Value Bowl and Mixed Plate suffixes', () => {
    const once = jpManualReplace(makeMenu([
      makeDayMenu(['バリューボウル', 'ミックスプレート'], []),
    ]));
    const twice = jpManualReplace(once);

    assert.equal(once.weekOne[0].plateLunch[0], 'バリューボウル (ミニボウル)');
    assert.equal(once.weekOne[0].plateLunch[1], 'ミックスプレート (メイン2品を選択)');
    assert.deepEqual(twice.weekOne[0].plateLunch, once.weekOne[0].plateLunch);
  });

  it('leaves unmatched items unchanged', () => {
    const result = jpManualReplace(makeMenu([
      makeDayMenu(['Regular plate lunch'], ['Regular grab and go']),
    ]));

    assert.equal(result.weekOne[0].plateLunch[0], 'Regular plate lunch');
    assert.equal(result.weekOne[0].grabAndGo[0], 'Regular grab and go');
  });

  it('rewrites an uncorrected donburi string with the legacy bowl rule', () => {
    const result = applyJapaneseRulesPreservingCorrections(
      [makeDayMenu(['Chicken Donburi'], [])],
      [makeDayMenu(['鶏丼'], [])],
      new Map(),
    );

    assert.equal(result[0].plateLunch[0], '鶏ボウル');
    assert.equal(result[0].name, '月曜日');
  });

  it('serves a saved correction such as 鶏丼 exactly', () => {
    const english = [makeDayMenu(
      ['Chicken Donburi', 'Chicken Bowl'],
      ['Tater Tots'],
    )];
    const corrections = new Map([['Chicken Donburi', '鶏丼']]);
    const freshTranslation = [makeDayMenu(['鶏丼', 'チキン丼'], ['テイタートッツ'])];
    const cachedMenu = [makeDayMenu(['鶏ボウル', 'チキン丼'], ['テイタートッツ'])];

    const fromNew = applyJapaneseRulesPreservingCorrections(
      english,
      freshTranslation,
      corrections,
    );
    const fromCache = applyJapaneseRulesPreservingCorrections(
      english,
      cachedMenu,
      corrections,
    );

    assert.equal(fromNew[0].plateLunch[0], '鶏丼');
    assert.equal(fromCache[0].plateLunch[0], '鶏丼');
    assert.equal(fromNew[0].plateLunch[1], 'チキンボウル');
    assert.equal(fromCache[0].plateLunch[1], 'チキンボウル');
    assert.equal(fromNew[0].grabAndGo[0], 'ポテトフライド');
    assert.equal(fromCache[0].grabAndGo[0], 'ポテトフライド');
    assert.equal(fromNew[0].name, '月曜日');
    assert.equal(fromCache[0].name, '月曜日');
    assert.equal(fromNew[0].specialMessage, 'Closed for holiday');
    assert.equal(fromCache[0].specialMessage, 'Closed for holiday');
  });
});
