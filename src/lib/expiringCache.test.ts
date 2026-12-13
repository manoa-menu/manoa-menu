import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createExpiringCache, storeResolvedPdfText } from './expiringCache';

describe('expiring cache', () => {
  it('forgets an entry after the ttl', () => {
    const cache = createExpiringCache<string>(1_000);
    cache.set('hours', 'Open', 1_000);
    assert.equal(cache.get('hours', 1_500), 'Open');
    assert.equal(cache.get('hours', 2_000), undefined);
    assert.equal(cache.get('hours', 2_500), undefined);
  });

  it('does not keep an empty PDF read', () => {
    const cache = createExpiringCache<Promise<string>>(30_000);
    const pending = Promise.resolve('');
    cache.set('menu.pdf', pending, 0);
    assert.equal(storeResolvedPdfText(cache, 'menu.pdf', ''), '');
    assert.equal(cache.get('menu.pdf', 1), undefined);

    const kept = Promise.resolve('Menu for the week');
    cache.set('menu.pdf', kept, 0);
    assert.equal(storeResolvedPdfText(cache, 'menu.pdf', 'Menu for the week'), 'Menu for the week');
    assert.equal(cache.get('menu.pdf', 1), kept);
  });
});
