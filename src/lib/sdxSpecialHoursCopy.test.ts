import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  formatSpecialHourLine,
  translateSpecialHourLabel,
} from './sdxSpecialHoursCopy';

describe('formatSpecialHourLine', () => {
  it('omits the colon when the entry has no label', () => {
    assert.equal(
      formatSpecialHourLine('', '07:00 AM - 10:00 AM', false, 'English'),
      '07:00 AM - 10:00 AM',
    );
    assert.equal(
      formatSpecialHourLine('   ', '11:00 AM - 02:00 PM', false, 'English'),
      '11:00 AM - 02:00 PM',
    );
    assert.equal(
      formatSpecialHourLine(':', '07:00 AM - 02:00 PM', false, 'Japanese'),
      '07:00 AM - 02:00 PM',
    );
  });

  it('keeps a single separator for labeled meals and prefixed labels', () => {
    assert.equal(
      formatSpecialHourLine(
        'Breakfast',
        '07:00 AM - 10:00 AM',
        false,
        'English',
      ),
      'Breakfast: 07:00 AM - 10:00 AM',
    );
    assert.equal(
      formatSpecialHourLine(
        'Breakfast:',
        '07:00 AM - 10:00 AM',
        false,
        'English',
      ),
      'Breakfast: 07:00 AM - 10:00 AM',
    );
    assert.equal(
      formatSpecialHourLine(
        'Thanksgiving : Brunch',
        '10:30 AM - 01:30 PM',
        false,
        'English',
      ),
      'Thanksgiving : Brunch: 10:30 AM - 01:30 PM',
    );
    assert.equal(
      formatSpecialHourLine(
        'Thanksgiving : Brunch:',
        '10:30 AM - 01:30 PM',
        false,
        'English',
      ),
      'Thanksgiving : Brunch: 10:30 AM - 01:30 PM',
    );
    assert.equal(
      formatSpecialHourLine('Hours', '11:00 AM - 02:00 PM', false, 'English'),
      'Hours: 11:00 AM - 02:00 PM',
    );
  });

  it('translates meal and closure labels without a second colon', () => {
    assert.equal(
      formatSpecialHourLine(
        'Breakfast',
        '07:00 AM - 10:00 AM',
        false,
        'Japanese',
      ),
      '朝食: 07:00 AM - 10:00 AM',
    );
    assert.equal(
      formatSpecialHourLine(
        'Thanksgiving : Brunch',
        '10:30 AM - 01:30 PM',
        false,
        'Japanese',
      ),
      'Thanksgiving : ブランチ: 10:30 AM - 01:30 PM',
    );
    assert.equal(
      formatSpecialHourLine('Closed', null, true, 'Japanese'),
      '休業',
    );
    assert.equal(formatSpecialHourLine('Closed', null, true, 'Korean'), '휴무');
    assert.equal(
      formatSpecialHourLine('Closed', null, true, 'Chinese'),
      '休息',
    );
    assert.equal(formatSpecialHourLine('', null, true, 'Japanese'), '休業');
    assert.equal(
      formatSpecialHourLine('Summer Break', null, true, 'Japanese'),
      '夏季休業',
    );
    assert.equal(
      translateSpecialHourLabel('Thanksgiving : Brunch', 'English'),
      'Thanksgiving : Brunch',
    );
  });
});
