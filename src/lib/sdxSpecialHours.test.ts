import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  describeTodaySpecialHours,
  formatSpecialHoursSummary,
  isSdxMenuBlank,
  parseSdxSpecialHours,
} from './sdxSpecialHours';
import { openStatusFromEntries } from './sdxOpenStatus';

function wrapState(state: unknown): string {
  return `<html><body><script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)};</script></body></html>`;
}

const sampleHtml = wrapState({
  composition: {
    subject: {
      regions: [{
        fragments: [{
          content: {
            main: {
              openingHours: {
                seasonalHours: [
                  {
                    from: '2026-05-16T06:00:00Z',
                    to: '2026-08-14T23:59:00Z',
                    openingHours: [{
                      days: [{ key: '1', value: 'Monday' }, { key: '0', value: 'Sunday' }],
                      hours: [{ allDay: false, label: 'Summer Break : ' }],
                    }],
                  },
                  {
                    from: '2026-08-17T06:00:00Z',
                    to: '2026-08-21T23:59:00Z',
                    openingHours: [{
                      days: [{ key: '1', value: 'Monday' }],
                      hours: [{
                        allDay: false,
                        startTime: { hour: '07', minute: '00', period: 'AM' },
                        finishTime: { hour: '08', minute: '30', period: 'AM' },
                        label: 'Breakfast',
                      }],
                    }],
                  },
                ],
              },
            },
          },
        }],
      }],
    },
  },
});

const timedHtml = wrapState({
  foo: {
    openingHours: {
      seasonalHours: [{
        from: '2026-05-26T06:00:00Z',
        to: '2026-08-14T23:59:00Z',
        openingHours: [
          {
            days: [{ value: 'Monday' }, { value: 'Friday' }],
            hours: [
              {
                label: 'Breakfast',
                startTime: { hour: '07', minute: '00', period: 'AM' },
                finishTime: { hour: '08', minute: '30', period: 'PM' },
              },
              {
                label: 'Lunch',
                startTime: { hour: '11', minute: '30', period: 'AM' },
                finishTime: { hour: '01', minute: '00', period: 'PM' },
              },
            ],
          },
          {
            days: [{ value: 'Saturday' }, { value: 'Sunday' }],
            hours: [{
              label: 'Brunch',
              startTime: { hour: '10', minute: '30', period: 'AM' },
              finishTime: { hour: '01', minute: '00', period: 'PM' },
            }],
          },
        ],
      }],
    },
  },
});

describe('parseSdxSpecialHours', () => {
  it('returns active summer closed hours', () => {
    const result = parseSdxSpecialHours(sampleHtml, new Date('2026-07-08T19:00:00Z'));
    assert.ok(result);
    assert.equal(result.dateRangeLabel, '05/16/2026 - 08/14/2026');
    assert.equal(result.blocks[0].daysLabel, 'Monday - Sunday');
    assert.equal(result.blocks[0].days.includes('Wednesday'), true);
    assert.equal(result.blocks[0].hours[0].label, 'Summer Break');
    assert.equal(result.blocks[0].hours[0].closed, true);
  });

  it('formats timed special-hour meals', () => {
    const result = parseSdxSpecialHours(timedHtml, new Date('2026-07-08T19:00:00Z'));
    assert.ok(result);
    assert.equal(result.blocks.length, 2);
    assert.equal(result.blocks[0].hours[0].timeRange, '07:00 AM - 08:30 PM');
    assert.equal(result.blocks[1].daysLabel, 'Saturday - Sunday');
  });

  it('closes winter break from an empty day list across the year boundary', () => {
    for (const [from, to] of [
      ['2026-12-19T10:00:00Z', '2027-01-04T10:00:00Z'],
      ['2026-12-20T10:00:00Z', '2027-01-04T10:00:00Z'],
    ] as const) {
      const html = wrapState({
        openingHours: {
          seasonalHours: [{
            from,
            to,
            openingHours: [{ days: [], hours: [{ allDay: 'false' }] }],
          }],
        },
      });
      const during = parseSdxSpecialHours(html, new Date('2026-12-25T20:00:00Z'));
      assert.ok(during);
      assert.equal(during.blocks[0].days.includes('Friday'), true);
      assert.equal(during.blocks[0].days.includes('Sunday'), true);
      assert.equal(during.blocks[0].hours[0].label, 'Closed');
      assert.equal(during.blocks[0].hours[0].closed, true);
      assert.equal(during.blocks[0].hours[0].allDay, undefined);
      const closed = openStatusFromEntries(during.blocks[0].hours, 12 * 60);
      assert.equal(closed.open, false);
      assert.equal(closed.closedAllDay, true);
      const summary = describeTodaySpecialHours(during, new Date('2026-12-25T20:00:00Z'));
      assert.deepEqual(summary, { label: 'Closed', timeRange: null });
      assert.equal(parseSdxSpecialHours(html, new Date('2026-12-18T20:00:00Z')), null);
      assert.equal(parseSdxSpecialHours(html, new Date('2027-01-05T20:00:00Z')), null);
      assert.ok(parseSdxSpecialHours(html, new Date('2027-01-04T20:00:00Z')));
      if (from.startsWith('2026-12-19')) {
        assert.ok(parseSdxSpecialHours(html, new Date('2026-12-19T20:00:00Z')));
      } else {
        assert.equal(parseSdxSpecialHours(html, new Date('2026-12-19T20:00:00Z')), null);
        assert.ok(parseSdxSpecialHours(html, new Date('2026-12-20T20:00:00Z')));
      }
    }
  });

  it('treats allDay true with no clock as open all day', () => {
    const html = wrapState({
      openingHours: {
        seasonalHours: [{
          from: '2026-12-13T10:00:00Z',
          to: '2026-12-13T10:00:00Z',
          openingHours: [{
            days: ['Sunday'],
            hours: [{ allDay: 'true', label: 'Brunch' }],
          }],
        }],
      },
    });
    const hours = parseSdxSpecialHours(html, new Date('2026-12-13T20:00:00Z'));
    assert.equal(hours?.blocks[0].hours[0].allDay, true);
    assert.equal(hours?.blocks[0].hours[0].closed, false);
    const status = openStatusFromEntries(hours?.blocks[0].hours ?? [], 3 * 60);
    assert.equal(status.open, true);
    assert.equal(status.closedAllDay, false);
  });

  it('drops a generic Hours label from the header line', () => {
    const summary = describeTodaySpecialHours({
      dateRangeLabel: 'Friday',
      from: '2026-12-04',
      to: '2026-12-04',
      blocks: [{
        daysLabel: 'Friday',
        days: ['Friday'],
        hours: [
          { label: '', timeRange: '07:00 AM - 10:00 AM', closed: false },
          { label: 'Hours', timeRange: '11:00 AM - 02:00 PM', closed: false },
        ],
      }],
    }, new Date('2026-12-04T20:00:00Z'));
    assert.ok(summary);
    assert.equal(summary.label, '');
    assert.equal(summary.timeRange, '07:00 AM - 10:00 AM · 11:00 AM - 02:00 PM');
    assert.equal(
      formatSpecialHoursSummary(summary),
      '07:00 AM - 10:00 AM · 11:00 AM - 02:00 PM',
    );
    assert.equal(formatSpecialHoursSummary({ label: 'Closed', timeRange: null }), 'Closed');
    assert.equal(formatSpecialHoursSummary({ label: 'Closed', timeRange: null }, 'Japanese'), '休業');
    assert.equal(formatSpecialHoursSummary({ label: 'Closed', timeRange: null }, 'Korean'), '휴무');
    assert.equal(formatSpecialHoursSummary({ label: 'Closed', timeRange: null }, 'Chinese'), '休息');
    assert.equal(
      formatSpecialHoursSummary(
        { label: 'Thanksgiving : Brunch', timeRange: '10:30 AM - 01:30 PM' },
        'English',
      ),
      'Thanksgiving : Brunch · 10:30 AM - 01:30 PM',
    );
    assert.equal(
      formatSpecialHoursSummary(
        { label: 'Thanksgiving : Brunch', timeRange: '10:30 AM - 01:30 PM' },
        'Japanese',
      ),
      'Thanksgiving : ブランチ · 10:30 AM - 01:30 PM',
    );
  });

  it('returns null when no seasonal window matches today', () => {
    const result = parseSdxSpecialHours(sampleHtml, new Date('2026-09-01T19:00:00Z'));
    assert.equal(result, null);
  });
});

describe('isSdxMenuBlank', () => {
  it('detects empty week menus', () => {
    assert.equal(isSdxMenuBlank([]), true);
    assert.equal(isSdxMenuBlank([{ meals: [] }, { meals: [] }]), true);
    assert.equal(isSdxMenuBlank([{ meals: [{ groups: [] }] }]), true);
  });

  it('treats placeholder-only menus as blank', () => {
    assert.equal(isSdxMenuBlank([{
      meals: [{
        groups: [{
          name: 'Entrees',
          items: [{ formalName: 'Have A Nice Day' }],
        }],
      }],
    }]), true);
    assert.equal(isSdxMenuBlank([{
      meals: [{
        groups: [{
          name: 'Entrees',
          items: [{ formalName: '  ' }],
        }],
      }],
    }]), true);
  });

  it('detects menus with real items', () => {
    assert.equal(isSdxMenuBlank([{
      meals: [{
        groups: [{
          name: 'Entrees',
          items: [{ formalName: 'Garlic Chicken' }],
        }],
      }],
    }]), false);
  });
});
