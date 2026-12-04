import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getCurrentDayOf, getCurrentWeekOf } from './dateFunctions';

describe('HST week boundaries', () => {
  it('keeps late Thursday UTC on the previous HST calendar day', () => {
    const beforeMidnight = new Date('2026-12-04T09:30:00Z');
    const afterMidnight = new Date('2026-12-04T10:30:00Z');
    assert.equal(getCurrentDayOf(beforeMidnight), '2026-12-03');
    assert.equal(getCurrentDayOf(afterMidnight), '2026-12-04');
    assert.equal(getCurrentWeekOf(beforeMidnight), '2026-11-29');
    assert.equal(getCurrentWeekOf(afterMidnight), '2026-11-29');
  });

  it('starts the next week on Sunday morning HST', () => {
    assert.equal(getCurrentWeekOf(new Date('2026-12-06T09:30:00Z')), '2026-11-29');
    assert.equal(getCurrentDayOf(new Date('2026-12-06T10:00:00Z')), '2026-12-06');
    assert.equal(getCurrentWeekOf(new Date('2026-12-06T10:00:00Z')), '2026-12-06');
  });
});
