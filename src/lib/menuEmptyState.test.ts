import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ccMenuFailureKind, emptyDayHeading, sdxTodayEmptyKind } from './menuEmptyState';

const lunch = {
  groups: [{ name: 'Grill', items: [{ formalName: 'Tofu' }] }],
};

describe('sdxTodayEmptyKind', () => {
  it('says closed today when the week is blank and the location is closed all day', () => {
    assert.equal(sdxTodayEmptyKind([], '2026-11-28', true), 'closed');
    assert.equal(sdxTodayEmptyKind([{ date: '2026-11-28', meals: [] }], '2026-11-28', true), 'closed');
  });

  it('says no menu today when today is empty but the closure is not all day', () => {
    assert.equal(sdxTodayEmptyKind([
      { date: '2026-11-27', meals: [lunch] },
      { date: '2026-11-28', meals: [] },
    ], '2026-11-28', false), 'no-menu');
  });

  it('leaves a week that does not include today alone', () => {
    assert.equal(sdxTodayEmptyKind([
      { date: '2026-09-08', meals: [lunch] },
    ], '2026-12-03', false), null);
  });

  it('says menu unavailable when today failed to load', () => {
    assert.equal(sdxTodayEmptyKind([
      { date: '2026-12-12', meals: [], status: 'unavailable' },
      { date: '2026-12-11', meals: [lunch] },
    ], '2026-12-12', true), 'unavailable');
    assert.equal(sdxTodayEmptyKind([
      { date: '2026-12-12', meals: [], status: 'unavailable' },
    ], '2026-12-12', true), 'unavailable');
  });

  it('shows Closed today only when Campus Center is closed all day', () => {
    assert.equal(ccMenuFailureKind(true), 'closed');
    assert.equal(ccMenuFailureKind(false), 'unavailable');
  });

  it('hides the empty state when today has a menu', () => {
    assert.equal(sdxTodayEmptyKind([
      { date: '2026-12-03', meals: [lunch] },
    ], '2026-12-03', false), null);
  });
});

describe('emptyDayHeading', () => {
  it('uses the English closed and no-menu labels', () => {
    assert.equal(emptyDayHeading('closed', 'English'), 'Closed today');
    assert.equal(emptyDayHeading('no-menu', 'English'), 'No menu today');
    assert.equal(emptyDayHeading('unavailable', 'English'), 'Menu Unavailable');
    assert.equal(emptyDayHeading('closed', 'Japanese'), '本日休業');
  });
});
