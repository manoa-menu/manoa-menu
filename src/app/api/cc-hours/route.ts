import { NextResponse } from 'next/server';

import { loadCcHours, resolveCcHoursStatus, type CcHoursResult } from '@/lib/ccHours';
import { readCcMenuCache } from '@/lib/ccMenuCache';
import { getTodayInHST } from '@/lib/ccMenuParsing';
import { CC_HOURS_CACHE_CONTROL, createExpiringCache, storeResolvedPdfText } from '@/lib/expiringCache';
import { extractPdfText } from '@/lib/pdfText';
import { selectCurrentWeekMenu } from '@/lib/scrapeCCUrl';
import { fetchUpstreamText, readUpstream } from '@/lib/upstreamFetch';
import type { DayMenu } from '@/types/menuTypes';

const CC_URL = 'https://uhm.sodexomyway.com/en-us/locations/campus-center-food-court';
const PDF_TEXT_TTL_MS = 30 * 60 * 1000;
const HOURS_TTL_MS = 60 * 1000;
const HOURS_KEY = 'cc';

const pdfTextCache = createExpiringCache<Promise<string>>(PDF_TEXT_TTL_MS);
const hoursCache = createExpiringCache<CcHoursResult>(HOURS_TTL_MS);

function readPdfText(href: string): Promise<string> {
  const cached = pdfTextCache.get(href);
  if (cached) return cached;
  const pending = readUpstream(
    href,
    async (response) => new Uint8Array(await response.arrayBuffer()),
  ).then(async (bytes) => {
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    if (header !== '%PDF-') return storeResolvedPdfText(pdfTextCache, href, '');
    const text = await extractPdfText(bytes);
    return storeResolvedPdfText(pdfTextCache, href, text);
  }).catch((error: unknown) => {
    pdfTextCache.delete(href);
    throw error;
  });
  pdfTextCache.set(href, pending);
  return pending;
}

function jsonHours(body: CcHoursResult, cacheControl: string) {
  return NextResponse.json(body, { headers: { 'Cache-Control': cacheControl } });
}

export async function GET() {
  const cached = hoursCache.get(HOURS_KEY);
  if (cached) return jsonHours(cached, CC_HOURS_CACHE_CONTROL);

  const now = new Date();
  try {
    const result = await loadCcHours(now, {
      fetchPage: () => fetchUpstreamText(CC_URL),
      readMenu: async (weekOf) => {
        const row = await readCcMenuCache(weekOf, 'English');
        return row ? row.menu as unknown as DayMenu[] : null;
      },
      readClosurePdf: async (html) => {
        const menu = await selectCurrentWeekMenu(html, getTodayInHST(now), readPdfText);
        if (!menu) return null;
        const text = await readPdfText(menu.href);
        return text || null;
      },
    });
    hoursCache.set(HOURS_KEY, result);
    console.log(
      `[cc-hours] Status: ${result.hours} specialHours=${result.specialHours?.dateRangeLabel ?? 'none'}`,
    );
    return jsonHours(result, CC_HOURS_CACHE_CONTROL);
  } catch (error) {
    console.error('Error resolving CC hours:', error);
    const fallback = resolveCcHoursStatus({
      now,
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    });
    return jsonHours(fallback, 'no-store');
  }
}

export const maxDuration = 30;
