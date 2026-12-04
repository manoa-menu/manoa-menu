import { NextResponse } from 'next/server';

import { loadCcHours, resolveCcHoursStatus } from '@/lib/ccHours';
import { readCcMenuCache } from '@/lib/ccMenuCache';
import { getTodayInHST } from '@/lib/ccMenuParsing';
import { extractPdfText } from '@/lib/pdfText';
import { selectCurrentWeekMenu } from '@/lib/scrapeCCUrl';
import { fetchUpstreamText, readUpstream } from '@/lib/upstreamFetch';
import type { DayMenu } from '@/types/menuTypes';

const CC_URL = 'https://uhm.sodexomyway.com/en-us/locations/campus-center-food-court';

const pdfTextCache = new Map<string, Promise<string>>();

function readPdfText(href: string): Promise<string> {
  const cached = pdfTextCache.get(href);
  if (cached) return cached;
  const pending = readUpstream(
    href,
    async (response) => new Uint8Array(await response.arrayBuffer()),
  ).then((bytes) => {
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') return '';
    return extractPdfText(bytes);
  }).catch((error: unknown) => {
    pdfTextCache.delete(href);
    throw error;
  });
  pdfTextCache.set(href, pending);
  return pending;
}

export async function GET() {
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
    console.log(
      `[cc-hours] Status: ${result.hours} specialHours=${result.specialHours?.dateRangeLabel ?? 'none'}`,
    );
    return NextResponse.json(result);
  } catch (error) {
    console.error('Error resolving CC hours:', error);
    const fallback = resolveCcHoursStatus({
      now,
      seasonal: [],
      menuClosed: false,
      pdfClosed: false,
    });
    return NextResponse.json(fallback);
  }
}

export const maxDuration = 30;
