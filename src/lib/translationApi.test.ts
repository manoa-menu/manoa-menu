import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  handleTranslationGet,
  handleTranslationPatch,
  parseTranslationPatchBody,
  translationApiError,
} from './translationApi';
import {
  storedMenuPatchWarning,
  type StoredMenuPatchResult,
  type TranslationReviewerPublic,
} from './translationReviewShared';

const kou: TranslationReviewerPublic = { name: 'Kou', languages: ['Japanese'] };
const max: TranslationReviewerPublic = { name: 'Max', languages: ['Chinese'] };
const listQuery = {
  language: 'Japanese',
  page: '1',
  q: null,
  status: null,
  kind: null,
  location: null,
  sort: null,
};

function captureErrors(fn: () => void): unknown[][] {
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args);
  };
  try {
    fn();
  } finally {
    console.error = original;
  }
  return logs;
}

function patchError(body: unknown): string {
  const parsed = parseTranslationPatchBody(body);
  assert.equal(parsed.ok, false);
  if (parsed.ok) {
    return '';
  }
  return parsed.error;
}

describe('parseTranslationPatchBody', () => {
  it('rejects null, arrays, and non-objects before reading fields', () => {
    for (const body of [null, [], ['x'], 'text', 1, true]) {
      assert.equal(patchError(body), 'Invalid request body');
    }
  });

  it('rejects wrong id and translation types', () => {
    assert.equal(patchError({ id: '1', translatedText: '鶏丼' }), 'Invalid translation id');
    assert.equal(patchError({ id: 1.5, translatedText: '鶏丼' }), 'Invalid translation id');
    assert.equal(patchError({ id: 0, translatedText: '鶏丼' }), 'Invalid translation id');
    assert.equal(patchError({ id: -3, translatedText: '鶏丼' }), 'Invalid translation id');
    assert.equal(patchError({ id: true, translatedText: '鶏丼' }), 'Invalid translation id');
    assert.equal(patchError({ id: 1, translatedText: 12 }), 'translatedText is required');
    assert.equal(patchError({ id: 1, translatedText: ['鶏丼'] }), 'translatedText is required');
    assert.equal(patchError({ id: 1 }), 'translatedText is required');
    assert.equal(
      patchError({ id: 1, resetToAi: 'true', translatedText: '鶏丼' }),
      'Invalid request body',
    );
  });

  it('rejects empty translations and accepts a trimmed correction', () => {
    assert.equal(patchError({ id: 4, translatedText: '   ' }), 'Translation cannot be empty.');
    assert.deepEqual(parseTranslationPatchBody({ id: 4, translatedText: ' 鶏丼 ' }), {
      ok: true,
      id: 4,
      action: 'save',
      translatedText: '鶏丼',
    });
    assert.deepEqual(parseTranslationPatchBody({ id: 4, resetToAi: true, translatedText: '' }), {
      ok: true,
      id: 4,
      action: 'reset',
    });
  });
});

describe('translation API responses', () => {
  it('preserves 401, 400, 403, and 404 without touching the database', async () => {
    let calls = 0;
    const deps = {
      getTranslationReviewRow: async () => {
        calls += 1;
        return { language: 'Japanese' };
      },
      saveTranslationCorrection: async () => {
        calls += 1;
        return { id: 4 };
      },
      resetTranslationToAi: async () => {
        calls += 1;
        return { id: 4 };
      },
    };

    const unauthorized = await handleTranslationPatch(null, { invalidJson: false, body: null }, deps);
    assert.equal(unauthorized.status, 401);

    const invalidJson = await handleTranslationPatch(
      kou,
      { invalidJson: true, body: undefined },
      deps,
    );
    assert.equal(invalidJson.status, 400);
    assert.deepEqual(invalidJson.body, { error: 'Invalid JSON' });

    const invalidBody = await handleTranslationPatch(kou, { invalidJson: false, body: null }, deps);
    assert.equal(invalidBody.status, 400);
    assert.deepEqual(invalidBody.body, { error: 'Invalid request body' });

    const empty = await handleTranslationPatch(
      kou,
      { invalidJson: false, body: { id: 4, translatedText: '' } },
      deps,
    );
    assert.equal(empty.status, 400);
    assert.equal(calls, 0);

    const missing = await handleTranslationPatch(
      kou,
      { invalidJson: false, body: { id: 4, translatedText: '鶏丼' } },
      {
        ...deps,
        getTranslationReviewRow: async () => null,
      },
    );
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { error: 'Translation not found.' });

    const forbidden = await handleTranslationPatch(
      kou,
      { invalidJson: false, body: { id: 4, translatedText: '닭덮밥' } },
      {
        ...deps,
        getTranslationReviewRow: async () => ({ language: 'Korean' }),
      },
    );
    assert.equal(forbidden.status, 403);
    assert.deepEqual(forbidden.body, { error: 'You cannot edit this language' });
  });

  it('returns a generic 500 and logs the underlying database error', () => {
    const secret = new Error('connect ECONNREFUSED password=secret');
    const logs = captureErrors(() => {
      const result = translationApiError(secret, 'save');
      assert.equal(result.status, 500);
      assert.deepEqual(result.body, { error: 'Could not save translation.' });
      assert.equal(JSON.stringify(result.body).includes('password'), false);
    });
    assert.equal(logs[0][0], '[translations] PATCH failed');
    assert.equal(logs[0][1], secret);

    const loadLogs = captureErrors(() => {
      const result = translationApiError(new Error('relation "SdxStringTranslation" does not exist'), 'load');
      assert.equal(result.status, 500);
      assert.deepEqual(result.body, { error: 'Could not load translations.' });
    });
    assert.equal(loadLogs[0][0], '[translations] GET failed');
  });

  it('maps a missing-row database error to 404 without leaking the driver message', () => {
    const logs = captureErrors(() => {
      const result = translationApiError({
        code: 'P2025',
        message: 'prisma update failed password=secret',
      }, 'save');
      assert.equal(result.status, 404);
      assert.deepEqual(result.body, { error: 'Translation not found.' });
    });
    assert.equal(logs.length, 0);
  });

  it('keeps known validation failures and reports a partial menu update', async () => {
    const logs = captureErrors(() => {
      const empty = translationApiError(new Error('Translation cannot be empty.'), 'save');
      assert.equal(empty.status, 400);
      assert.deepEqual(empty.body, { error: 'Translation cannot be empty.' });
    });
    assert.equal(logs.length, 0);

    const saved = await handleTranslationPatch(
      kou,
      { invalidJson: false, body: { id: 4, translatedText: '鶏丼' } },
      {
        getTranslationReviewRow: async () => ({ language: 'Japanese' }),
        saveTranslationCorrection: async (options) => ({
          id: options.id,
          translatedText: options.translatedText,
          isCorrected: true,
          storedMenuPatch: { updated: 1, failed: 2, lookupFailed: false },
        }),
        resetTranslationToAi: async () => {
          throw new Error('reset should not run');
        },
      },
    );
    assert.equal(saved.status, 200);
    const body = saved.body as { storedMenuPatch: StoredMenuPatchResult };
    assert.equal(body.storedMenuPatch.updated, 1);
    assert.equal(body.storedMenuPatch.failed, 2);
    assert.equal(
      storedMenuPatchWarning(body.storedMenuPatch),
      'Saved the correction, but 2 cached menus could not be updated.',
    );
    assert.equal(storedMenuPatchWarning({ updated: 3, failed: 0, lookupFailed: false }), null);
    assert.equal(
      storedMenuPatchWarning({ updated: 0, failed: 0, lookupFailed: true }),
      'Saved the correction, but cached menus could not be updated.',
    );
  });

  it('hides database failures on GET and still returns 400, 401, and 403', async () => {
    const unauthorized = await handleTranslationGet(null, listQuery, {
      ensureSdxTranslationCacheBackfilled: async () => undefined,
      listTranslationReviews: async () => ({ rows: [] }),
    });
    assert.equal(unauthorized.status, 401);

    const missingLanguage = await handleTranslationGet(kou, { ...listQuery, language: 'Spanish' }, {
      ensureSdxTranslationCacheBackfilled: async () => undefined,
      listTranslationReviews: async () => ({ rows: [] }),
    });
    assert.equal(missingLanguage.status, 400);
    assert.deepEqual(missingLanguage.body, { error: 'Invalid or missing language' });

    const forbidden = await handleTranslationGet(
      max,
      listQuery,
      {
        ensureSdxTranslationCacheBackfilled: async () => undefined,
        listTranslationReviews: async () => ({ rows: [] }),
      },
    );
    assert.equal(forbidden.status, 403);

    const secret = new Error('prisma findMany password=secret');
    const logs: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args);
    };
    try {
      const failed = await handleTranslationGet(kou, listQuery, {
        ensureSdxTranslationCacheBackfilled: async () => {
          throw secret;
        },
        listTranslationReviews: async () => ({ rows: [] }),
      });
      assert.equal(failed.status, 500);
      assert.deepEqual(failed.body, { error: 'Could not load translations.' });
      assert.equal(JSON.stringify(failed.body).includes('password'), false);
    } finally {
      console.error = original;
    }
    assert.equal(logs[0][1], secret);
  });

  it('returns 500 when saving throws an unexpected database error', async () => {
    const secret = new Error('update failed password=secret');
    const logs: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logs.push(args);
    };
    try {
      const failed = await handleTranslationPatch(
        kou,
        { invalidJson: false, body: { id: 4, translatedText: '鶏丼' } },
        {
          getTranslationReviewRow: async () => ({ language: 'Japanese' }),
          saveTranslationCorrection: async () => {
            throw secret;
          },
          resetTranslationToAi: async () => ({ id: 4 }),
        },
      );
      assert.equal(failed.status, 500);
      assert.deepEqual(failed.body, { error: 'Could not save translation.' });
      assert.equal(JSON.stringify(failed.body).includes('password'), false);
    } finally {
      console.error = original;
    }
    assert.equal(logs[0][1], secret);
  });
});
