import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ccMenuMarksTodayClosed,
  isClosedSpecialMessage,
  listPdfClosedDates,
  loadCcHours,
  pdfMarksTodayClosed,
  resolveCcHoursStatus,
} from './ccHours';
import { parseSdxOpeningHours } from './sdxSpecialHours';
import { getCurrentWeekOf } from './dateFunctions';

function wrapState(state: unknown): string {
  return `<html><body><script>window.__PRELOADED_STATE__ = ${JSON.stringify(state)};</script></body></html>`;
}

const campusCenterHtml = wrapState({
  openingHours: {
    seasonalHours: [
      {
        from: '2026-11-11T06:00:00Z',
        to: '2026-11-11T23:59:59Z',
        openingHours: [{
          days: ['Wednesday'],
          hours: [{ allDay: 'false', label: 'Veterans Day' }],
        }],
      },
      {
        from: '2026-08-24T06:00:00Z',
        to: '2026-12-18T23:59:59Z',
        openingHours: [{
          days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          hours: [{
            label: 'Semester',
            startTime: { hour: '07', minute: '00', period: 'AM' },
            finishTime: { hour: '02', minute: '00', period: 'PM' },
          }],
        }],
      },
      {
        from: '2026-11-26T06:00:00Z',
        to: '2026-11-26T23:59:59Z',
        openingHours: [{
          days: ['Thursday'],
          hours: [{ label: 'Thanksgiving' }],
        }],
      },
      {
        from: '2026-11-27T06:00:00Z',
        to: '2026-11-29T23:59:59Z',
        openingHours: [{
          days: ['Friday', 'Saturday', 'Sunday'],
          hours: [{ label: 'Thanksgiving Weekend' }],
        }],
      },
    ],
  },
});

const seasonal = parseSdxOpeningHours(campusCenterHtml).seasonal;
const thanksgivingPdf = [
  'Menu for the week of November 23 – November 27, 2026',
  'CLOSED FOR THANKSGIVING THURSDAY 11/26 & FRIDAY 11/27',
].join('\n');
const veteransPdf = [
  'Menu for the week of November 9 – November 13, 2026',
  'Wednesday',
  'CLOSED : VETERANS DAY',
].join('\n');

describe('Campus Center special hours', () => {
  it('closes Veterans Day instead of using the weekday schedule', () => {
    const status = resolveCcHoursStatus({
      now: new Date('2026-11-11T20:00:00Z'),
      seasonal,
      menuClosed: false,
      pdfClosed: false,
    });
    assert.equal(status.hours, 'Closed');
    assert.equal(status.closedAllDay, true);
    assert.equal(status.specialHours?.blocks[0].hours[0].label, 'Veterans Day');
  });

  it('prefers the one-day holiday over a longer semester window', () => {
    const status = resolveCcHoursStatus({
      now: new Date('2026-11-11T20:00:00Z'),
      seasonal,
      menuClosed: false,
      pdfClosed: false,
    });
    assert.equal(status.specialHours?.dateRangeLabel, '11/11/2026 - 11/11/2026');
  });

  it('closes Thanksgiving and the Friday after', () => {
    const thursday = resolveCcHoursStatus({
      now: new Date('2026-11-26T20:00:00Z'),
      seasonal,
      menuClosed: false,
      pdfClosed: false,
    });
    const friday = resolveCcHoursStatus({
      now: new Date('2026-11-27T20:00:00Z'),
      seasonal,
      menuClosed: false,
      pdfClosed: false,
    });
    assert.equal(thursday.hours, 'Closed');
    assert.equal(thursday.specialHours?.blocks[0].hours[0].label, 'Thanksgiving');
    assert.equal(friday.hours, 'Closed');
    assert.equal(friday.specialHours?.blocks[0].hours[0].label, 'Thanksgiving Weekend');
  });

  it('keeps the regular Mon-Fri 7:00-14:00 schedule when no special hours apply', () => {
    const open = resolveCcHoursStatus({
      now: new Date('2026-11-10T20:00:00Z'),
      seasonal,
      menuClosed: false,
      pdfClosed: false,
    });
    const early = resolveCcHoursStatus({
      now: new Date('2026-11-30T16:30:00Z'),
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    });
    const closing = resolveCcHoursStatus({
      now: new Date('2026-12-01T00:00:00Z'),
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    });
    const saturday = resolveCcHoursStatus({
      now: new Date('2026-12-05T20:00:00Z'),
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    });

    assert.equal(open.hours, 'Open');
    assert.equal(open.specialHours?.blocks[0].hours[0].label, 'Semester');
    assert.equal(resolveCcHoursStatus({
      now: new Date('2026-11-30T20:00:00Z'),
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    }).hours, 'Open');
    assert.equal(early.hours, 'Closed');
    assert.equal(early.closedAllDay, false);
    assert.equal(closing.hours, 'Closed');
    assert.equal(closing.closedAllDay, false);
    assert.equal(saturday.hours, 'Closed');
    assert.equal(saturday.closedAllDay, true);
  });
});

describe('Campus Center menu and PDF closures', () => {
  it('recognizes a CLOSED special message', () => {
    assert.equal(isClosedSpecialMessage('CLOSED : VETERANS DAY'), true);
    assert.equal(isClosedSpecialMessage('Have a nice day'), false);
    assert.equal(ccMenuMarksTodayClosed([
      { name: 'Monday', specialMessage: '' },
      { name: 'Tuesday', specialMessage: '' },
      { name: 'Wednesday', specialMessage: 'CLOSED : VETERANS DAY' },
    ], { year: 2026, month: 10, day: 11 }), true);
  });

  it('closes the day from the menu message when special hours are missing', () => {
    const status = resolveCcHoursStatus({
      now: new Date('2026-11-11T20:00:00Z'),
      seasonal: [],
      menuClosed: true,
      pdfClosed: false,
    });
    assert.equal(status.hours, 'Closed');
    assert.equal(status.closedAllDay, true);
  });

  it('reads Thanksgiving dates from the weekly PDF banner', () => {
    const today = { year: 2026, month: 10, day: 26 };
    assert.deepEqual(listPdfClosedDates(thanksgivingPdf, today).sort(), ['2026-11-26', '2026-11-27']);
    assert.equal(pdfMarksTodayClosed(thanksgivingPdf, today), true);
    assert.equal(pdfMarksTodayClosed(thanksgivingPdf, { year: 2026, month: 10, day: 25 }), false);
  });

  it('reads a weekday CLOSED note inside the PDF', () => {
    assert.equal(pdfMarksTodayClosed(veteransPdf, { year: 2026, month: 10, day: 11 }), true);
    assert.equal(pdfMarksTodayClosed(veteransPdf, { year: 2026, month: 10, day: 10 }), false);
  });

  it('closes only the abbreviated day block that says CLOSED', () => {
    const pdf = [
      'Menu for the week of December 7 – December 11, 2026',
      'Mon',
      '12/07',
      'Teriyaki chicken',
      'Tue',
      '12/08',
      'CLOSED',
      'Wed',
      '12/09',
      'Hamburger steak',
      'Thurs',
      '12/10',
      'Kalua pork',
      'Fri',
      '12/11',
      'Fish sandwich',
    ].join('\n');
    const today = { year: 2026, month: 11, day: 8 };
    assert.deepEqual(listPdfClosedDates(pdf, today), ['2026-12-08']);
    assert.equal(pdfMarksTodayClosed(pdf, today), true);
    assert.equal(pdfMarksTodayClosed(pdf, { year: 2026, month: 11, day: 9 }), false);
    assert.equal(pdfMarksTodayClosed(pdf, { year: 2026, month: 11, day: 7 }), false);
  });
});

describe('loadCcHours', () => {
  it('does not download the PDF when special hours already close the day', async () => {
    let pdfReads = 0;
    const result = await loadCcHours(new Date('2026-11-11T20:00:00Z'), {
      fetchPage: async () => campusCenterHtml,
      readMenu: async (weekOf) => {
        assert.equal(weekOf, '2026-11-08');
        assert.equal(weekOf, getCurrentWeekOf(new Date('2026-11-11T20:00:00Z')));
        return null;
      },
      readClosurePdf: async () => {
        pdfReads += 1;
        return thanksgivingPdf;
      },
    });
    assert.equal(result.hours, 'Closed');
    assert.equal(pdfReads, 0);
  });

  it('uses the PDF when the page has no special hours and the regular schedule would be open', async () => {
    const result = await loadCcHours(new Date('2026-11-26T20:00:00Z'), {
      fetchPage: async () => '<html></html>',
      readMenu: async () => null,
      readClosurePdf: async () => thanksgivingPdf,
    });
    assert.equal(result.hours, 'Closed');
    assert.equal(result.closedAllDay, true);
  });

  it('stays open on a weekday the PDF does not mark closed', async () => {
    const result = await loadCcHours(new Date('2026-11-25T20:00:00Z'), {
      fetchPage: async () => '<html></html>',
      readMenu: async () => [{ name: 'Wednesday', specialMessage: '' }],
      readClosurePdf: async () => thanksgivingPdf,
    });
    assert.equal(result.hours, 'Open');
  });

  it('falls back to the regular schedule when the location page cannot be loaded', async () => {
    const result = await loadCcHours(new Date('2026-11-10T20:00:00Z'), {
      fetchPage: async () => {
        throw new Error('offline');
      },
      readMenu: async () => null,
      readClosurePdf: async () => null,
    });
    assert.equal(result.hours, 'Open');
    assert.equal(result.specialHours, null);
  });
});
