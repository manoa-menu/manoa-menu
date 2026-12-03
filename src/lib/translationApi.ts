import { reviewerCanAccessLanguage } from '@/lib/translationReviewers';
import {
  parseTranslationKind,
  parseTranslationLanguage,
  parseTranslationLocation,
  parseTranslationSort,
  parseTranslationStatus,
  type TranslationReviewKind,
  type TranslationReviewLanguage,
  type TranslationReviewLocation,
  type TranslationReviewerPublic,
  type TranslationReviewSort,
  type TranslationReviewStatus,
} from '@/lib/translationReviewShared';

export type TranslationApiResult = {
  status: number;
  body: unknown;
};

export type TranslationPatchBody =
  | { ok: true; id: number; action: 'reset' }
  | { ok: true; id: number; action: 'save'; translatedText: string }
  | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

export function parseTranslationPatchBody(body: unknown): TranslationPatchBody {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Invalid request body' };
  }

  const { id, translatedText, resetToAi } = body;
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
    return { ok: false, error: 'Invalid translation id' };
  }
  if (resetToAi !== undefined && typeof resetToAi !== 'boolean') {
    return { ok: false, error: 'Invalid request body' };
  }
  if (resetToAi === true) {
    return { ok: true, id, action: 'reset' };
  }
  if (typeof translatedText !== 'string') {
    return { ok: false, error: 'translatedText is required' };
  }
  const trimmed = translatedText.trim();
  if (!trimmed) {
    return { ok: false, error: 'Translation cannot be empty.' };
  }
  return { ok: true, id, action: 'save', translatedText: trimmed };
}

const CLIENT_ERROR_STATUS = new Map<string, number>([
  ['Translation not found.', 404],
  ['Translation cannot be empty.', 400],
]);

function isRecordNotFound(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: unknown }).code === 'P2025';
}

export function translationApiError(
  error: unknown,
  action: 'load' | 'save',
): TranslationApiResult {
  if (isRecordNotFound(error)) {
    return { status: 404, body: { error: 'Translation not found.' } };
  }
  if (error instanceof Error) {
    const status = CLIENT_ERROR_STATUS.get(error.message);
    if (status) {
      return { status, body: { error: error.message } };
    }
  }
  console.error(
    action === 'load' ? '[translations] GET failed' : '[translations] PATCH failed',
    error,
  );
  return {
    status: 500,
    body: {
      error: action === 'load' ? 'Could not load translations.' : 'Could not save translation.',
    },
  };
}

export type TranslationListQuery = {
  language: string | null;
  page: string | null;
  q: string | null;
  status: string | null;
  kind: string | null;
  location: string | null;
  sort: string | null;
};

export async function handleTranslationGet(
  reviewer: TranslationReviewerPublic | null,
  query: TranslationListQuery,
  deps: {
    ensureSdxTranslationCacheBackfilled: (language: string) => Promise<void>;
    listTranslationReviews: (options: {
      language: TranslationReviewLanguage;
      status: TranslationReviewStatus;
      kind: TranslationReviewKind;
      location: TranslationReviewLocation;
      sort: TranslationReviewSort;
      query: string;
      page: number;
    }) => Promise<unknown>;
  },
): Promise<TranslationApiResult> {
  if (!reviewer) {
    return { status: 401, body: { error: 'Unauthorized' } };
  }

  const language = parseTranslationLanguage(query.language);
  if (!language) {
    return { status: 400, body: { error: 'Invalid or missing language' } };
  }
  if (!reviewerCanAccessLanguage(reviewer, language)) {
    return { status: 403, body: { error: 'You cannot edit this language' } };
  }

  const page = Number.parseInt(query.page ?? '1', 10);
  try {
    await deps.ensureSdxTranslationCacheBackfilled(language);
    const result = await deps.listTranslationReviews({
      language,
      status: parseTranslationStatus(query.status),
      kind: parseTranslationKind(query.kind),
      location: parseTranslationLocation(query.location),
      sort: parseTranslationSort(query.sort),
      query: query.q ?? '',
      page: Number.isFinite(page) ? page : 1,
    });
    return { status: 200, body: result };
  } catch (error) {
    return translationApiError(error, 'load');
  }
}

export async function handleTranslationPatch(
  reviewer: TranslationReviewerPublic | null,
  parsed: { invalidJson: boolean; body: unknown },
  deps: {
    getTranslationReviewRow: (id: number) => Promise<{ language: string } | null>;
    saveTranslationCorrection: (options: {
      id: number;
      translatedText: string;
      correctedBy: string;
    }) => Promise<unknown>;
    resetTranslationToAi: (id: number) => Promise<unknown>;
  },
): Promise<TranslationApiResult> {
  if (!reviewer) {
    return { status: 401, body: { error: 'Unauthorized' } };
  }
  if (parsed.invalidJson) {
    return { status: 400, body: { error: 'Invalid JSON' } };
  }

  const request = parseTranslationPatchBody(parsed.body);
  if (!request.ok) {
    return { status: 400, body: { error: request.error } };
  }

  try {
    const existing = await deps.getTranslationReviewRow(request.id);
    if (!existing) {
      return { status: 404, body: { error: 'Translation not found.' } };
    }
    if (!reviewerCanAccessLanguage(reviewer, existing.language)) {
      return { status: 403, body: { error: 'You cannot edit this language' } };
    }

    const row = request.action === 'reset'
      ? await deps.resetTranslationToAi(request.id)
      : await deps.saveTranslationCorrection({
        id: request.id,
        translatedText: request.translatedText,
        correctedBy: reviewer.name,
      });
    return { status: 200, body: row };
  } catch (error) {
    return translationApiError(error, 'save');
  }
}
