import { NextRequest, NextResponse } from 'next/server';

import {
  getTranslationReviewRow,
  listTranslationReviews,
  resetTranslationToAi,
  saveTranslationCorrection,
} from '@/lib/translationReview';
import { ensureSdxTranslationCacheBackfilled } from '@/lib/sdxTranslationCache';
import { handleTranslationGet, handleTranslationPatch } from '@/lib/translationApi';
import {
  TRANSLATION_REVIEW_COOKIE,
  getReviewerByToken,
} from '@/lib/translationReviewers';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function getReviewerFromRequest(req: NextRequest) {
  const cookieToken = req.cookies.get(TRANSLATION_REVIEW_COOKIE)?.value;
  const queryToken = req.nextUrl.searchParams.get('key');
  return getReviewerByToken(cookieToken) ?? getReviewerByToken(queryToken);
}

export async function GET(req: NextRequest) {
  const result = await handleTranslationGet(
    getReviewerFromRequest(req),
    {
      language: req.nextUrl.searchParams.get('language'),
      page: req.nextUrl.searchParams.get('page'),
      q: req.nextUrl.searchParams.get('q'),
      status: req.nextUrl.searchParams.get('status'),
      kind: req.nextUrl.searchParams.get('kind'),
      location: req.nextUrl.searchParams.get('location'),
      sort: req.nextUrl.searchParams.get('sort'),
    },
    {
      ensureSdxTranslationCacheBackfilled,
      listTranslationReviews,
    },
  );

  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.status === 200 ? { 'Cache-Control': 'no-store' } : undefined,
  });
}

export async function PATCH(req: NextRequest) {
  const reviewer = getReviewerFromRequest(req);
  let invalidJson = false;
  let body: unknown;
  if (reviewer) {
    try {
      body = await req.json();
    } catch {
      invalidJson = true;
    }
  }

  const result = await handleTranslationPatch(
    reviewer,
    { invalidJson, body },
    {
      getTranslationReviewRow,
      saveTranslationCorrection,
      resetTranslationToAi,
    },
  );

  return NextResponse.json(result.body, { status: result.status });
}
