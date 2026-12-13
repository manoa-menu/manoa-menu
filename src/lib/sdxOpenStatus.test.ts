import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeTodaySpecialHours, timeRangeContains } from './sdxSpecialHours';
import { openStatusFromEntries, resolveGatewayStatus } from './sdxOpenStatus';

function wrapState(state: unknown): string {
  return `<html><body>
    <div class="OpenChipstyles__Wrapper-sc-1vubns5-0">
      <div class="container closed"><div class="text">Closed</div></div>
    </div>
    <script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)};</script>
  </body></html>`;
}

const gatewayHtml = wrapState({
  composition: {
    subject: {
      openingHours: {
        standardHours: [
          {
            days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'],
            hours: [
              {
                label: 'Breakfast',
                startTime: { hour: '07', minute: '00', period: 'AM' },
                finishTime: { hour: '10', minute: '00', period: 'AM' },
              },
              {
                label: 'Lunch',
                startTime: { hour: '11', minute: '00', period: 'AM' },
                finishTime: { hour: '02', minute: '00', period: 'PM' },
              },
              {
                label: 'Dinner',
                startTime: { hour: '05', minute: '00', period: 'PM' },
                finishTime: { hour: '07', minute: '30', period: 'PM' },
              },
            ],
          },
          {
            days: ['Friday'],
            hours: [
              {
                label: 'Breakfast',
                startTime: { hour: '07', minute: '00', period: 'AM' },
                finishTime: { hour: '10', minute: '00', period: 'AM' },
              },
              {
                label: 'Lunch',
                startTime: { hour: '11', minute: '00', period: 'AM' },
                finishTime: { hour: '02', minute: '00', period: 'PM' },
              },
            ],
          },
        ],
        seasonalHours: [
          {
            from: '2026-11-26T06:09:45Z',
            to: '2026-11-27T23:59:59Z',
            openingHours: [{
              days: ['Thursday', 'Friday'],
              hours: [{
                label: 'Thanksgiving : Brunch',
                startTime: { hour: '10', minute: '30', period: 'AM' },
                finishTime: { hour: '01', minute: '30', period: 'PM' },
              }],
            }],
          },
          {
            from: '2026-11-28T06:00:00Z',
            to: '2026-11-29T23:59:59Z',
            openingHours: [{
              days: ['Saturday', 'Sunday'],
              hours: [{ label: 'Thanksgiving Weekend' }],
            }],
          },
        ],
      },
    },
  },
});

describe('resolveGatewayStatus', () => {
  it('treats breakfast as open even when the static Open chip says Closed', () => {
    const status = resolveGatewayStatus(gatewayHtml, new Date('2026-12-03T17:00:00Z'));
    assert.equal(status.hours, 'Open');
    assert.equal(status.closedAllDay, false);
    assert.equal(status.specialHours, null);
  });

  it('is closed between breakfast and lunch, then open for lunch and dinner', () => {
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-03T20:00:00Z')).hours, 'Closed');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-03T20:30:00Z')).hours, 'Closed');
    assert.equal(
      resolveGatewayStatus(gatewayHtml, new Date('2026-12-03T20:30:00Z')).closedAllDay,
      false,
    );
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-03T21:00:00Z')).hours, 'Open');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-04T03:00:00Z')).hours, 'Open');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-04T05:30:00Z')).hours, 'Closed');
  });

  it('keeps Friday breakfast and lunch, and does not invent Friday dinner', () => {
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-04T18:00:00Z')).hours, 'Open');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-05T03:00:00Z')).hours, 'Closed');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-12-05T03:00:00Z')).closedAllDay, false);
  });

  it('is closed all day on Saturday when no weekend meal is posted', () => {
    const status = resolveGatewayStatus(gatewayHtml, new Date('2026-12-05T21:00:00Z'));
    assert.equal(status.hours, 'Closed');
    assert.equal(status.closedAllDay, true);
  });

  it('lets Thanksgiving brunch replace the regular breakfast window', () => {
    const before = resolveGatewayStatus(gatewayHtml, new Date('2026-11-26T18:00:00Z'));
    const during = resolveGatewayStatus(gatewayHtml, new Date('2026-11-26T21:00:00Z'));
    const after = resolveGatewayStatus(gatewayHtml, new Date('2026-11-26T23:30:00Z'));

    assert.equal(before.hours, 'Closed');
    assert.equal(before.closedAllDay, false);
    assert.equal(during.hours, 'Open');
    assert.equal(during.specialHours?.blocks[0].hours[0].label, 'Thanksgiving : Brunch');
    assert.equal(after.hours, 'Closed');
    assert.equal(resolveGatewayStatus(gatewayHtml, new Date('2026-11-27T22:00:00Z')).hours, 'Open');
  });

  it('closes Thanksgiving weekend even though Saturday has no regular hours', () => {
    const status = resolveGatewayStatus(gatewayHtml, new Date('2026-11-28T21:00:00Z'));
    assert.equal(status.hours, 'Closed');
    assert.equal(status.closedAllDay, true);
    assert.equal(status.specialHours?.blocks[0].hours[0].label, 'Thanksgiving Weekend');
  });
});

describe('describeTodaySpecialHours', () => {
  it('shows the brunch label and time range on Thanksgiving', () => {
    const status = resolveGatewayStatus(gatewayHtml, new Date('2026-11-26T21:00:00Z'));
    const summary = describeTodaySpecialHours(status.specialHours, new Date('2026-11-26T21:00:00Z'));
    assert.deepEqual(summary, {
      label: 'Thanksgiving : Brunch',
      timeRange: '10:30 AM - 01:30 PM',
    });
  });

  it('rejects an inverted Hale Aloha range and an equal range', () => {
    assert.equal(timeRangeContains('10:30 PM - 01:00 PM', 22 * 60 + 30), false);
    assert.equal(timeRangeContains('10:30 PM - 01:00 PM', 13 * 60), false);
    assert.equal(timeRangeContains('07:00 AM - 07:00 AM', 7 * 60), false);
    assert.equal(timeRangeContains('10:00 PM - 02:00 AM', 23 * 60), true);
    assert.equal(timeRangeContains('10:00 PM - 02:00 AM', 60), true);
    assert.equal(timeRangeContains('10:00 PM - 02:00 AM', 3 * 60), false);
    assert.equal(timeRangeContains('07:00 AM - 10:00 AM', 7 * 60), true);
    assert.equal(timeRangeContains('07:00 AM - 10:00 AM', 10 * 60), false);
    const status = openStatusFromEntries([
      { label: '', timeRange: '10:30 PM - 01:00 PM', closed: false },
    ], 12 * 60);
    assert.equal(status.open, false);
    assert.equal(status.closedAllDay, true);
  });

  it('shows a closure label without a time range', () => {
    const status = resolveGatewayStatus(gatewayHtml, new Date('2026-11-28T21:00:00Z'));
    const summary = describeTodaySpecialHours(status.specialHours, new Date('2026-11-28T21:00:00Z'));
    assert.deepEqual(summary, { label: 'Thanksgiving Weekend', timeRange: null });
  });
});
