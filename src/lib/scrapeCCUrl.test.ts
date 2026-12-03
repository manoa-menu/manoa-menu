import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { selectCurrentWeekMenu } from './scrapeCCUrl';

const novTwentyFour = { year: 2026, month: 10, day: 24 };
const heading = 'Menu for the week of November 23 – November 27, 2026';

describe('selectCurrentWeekMenu', () => {
  it('matches a single-date label without reading the PDF', async () => {
    let reads = 0;
    const html = `
      <a href="https://media-prd.sodexomyway.net/web/en-us/media/snack%20box%20menu_tcm17-97371.pdf">
        Campus Center Food Court Menu Nov 23
      </a>
    `;
    const match = await selectCurrentWeekMenu(html, novTwentyFour, async () => {
      reads += 1;
      return heading;
    });
    assert.ok(match);
    assert.equal(match.label.includes('Nov 23'), true);
    assert.equal(reads, 0);
  });

  it('falls back to the week heading inside an undated PDF', async () => {
    const html = `
      <a href="https://media-prd.sodexomyway.net/snack%20box%20menu_tcm17-97371.pdf">
        Campus Center Food Court Menu
      </a>
    `;
    const match = await selectCurrentWeekMenu(html, novTwentyFour, async () => heading);
    assert.ok(match);
    assert.equal(match.href, 'https://media-prd.sodexomyway.net/snack%20box%20menu_tcm17-97371.pdf');
    assert.equal(match.startDate.getFullYear(), 2026);
    assert.equal(match.startDate.getMonth(), 10);
    assert.equal(match.startDate.getDate(), 23);
    assert.equal(match.endDate.getDate(), 27);
  });
});
