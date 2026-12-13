/* eslint-disable max-len */
import { JSDOM, VirtualConsole } from 'jsdom';
import { fetchUpstreamText, readUpstream } from './upstreamFetch';

import {
  collectCandidatesFromDom,
  collectCandidatesFromEmbeddedJson,
  findCurrentWeekMenu,
  formatDateParts,
  getTodayInHST,
  isTodayWithinRange,
  mergeMenuCandidates,
  normalizePdfHref,
  parsePdfWeekHeading,
  rangeOverlapsCurrentWeek,
  type DateParts,
  type MenuCandidate,
} from '@/lib/ccMenuParsing';
import { extractPdfText } from '@/lib/pdfText';
import { parseOpenChipStatus } from '@/lib/openChipStatus';
import { parseSdxSpecialHours, SdxSpecialHours } from '@/lib/sdxSpecialHours';

async function readPdfText(href: string): Promise<string> {
  const bytes = await readUpstream(href, async (response) => new Uint8Array(await response.arrayBuffer()));
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') return '';
  return extractPdfText(bytes);
}

function pdfLinksFromDocument(doc: Document): { href: string; label: string }[] {
  const links: { href: string; label: string }[] = [];
  const seen = new Set<string>();
  doc.querySelectorAll('a[href]').forEach((node) => {
    const raw = node.getAttribute('href') ?? '';
    if (!/\.pdf(?:[?#]|$)/i.test(raw)) return;
    const href = normalizePdfHref(raw);
    if (seen.has(href)) return;
    seen.add(href);
    const label = [node.textContent, node.getAttribute('aria-label'), node.getAttribute('title')]
      .filter(Boolean)
      .join(' ')
      .trim();
    links.push({ href, label });
  });
  return links;
}

export async function selectCurrentWeekMenu(
  html: string,
  today: DateParts,
  readText?: (href: string) => Promise<string>,
): Promise<MenuCandidate | null> {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('error', () => {});
  const dom = new JSDOM(html, { virtualConsole });
  const doc = dom.window.document;
  const candidates = mergeMenuCandidates(
    collectCandidatesFromDom(doc, today),
    collectCandidatesFromEmbeddedJson(html, today),
  );
  const dated = new Set(candidates.map((candidate) => candidate.href));
  const undated = pdfLinksFromDocument(doc).filter((link) => !dated.has(link.href));
  dom.window.close();

  const direct = findCurrentWeekMenu(candidates, today);
  if (direct || !readText) return direct;

  const pending = undated.slice(0, 4);
  for (let index = 0; index < pending.length; index += 1) {
    const link = pending[index];
    try {
      const text = await readText(link.href);
      const heading = parsePdfWeekHeading(text, today);
      if (!heading) continue;
      const candidate: MenuCandidate = {
        href: link.href,
        label: link.label,
        startDate: heading.startDate,
        endDate: heading.endDate,
      };
      const matches = isTodayWithinRange(today, candidate.startDate, candidate.endDate)
        || rangeOverlapsCurrentWeek(today, candidate.startDate, candidate.endDate);
      if (matches) return candidate;
    } catch (error) {
      console.warn('[scrapeCCUrl] PDF heading fallback failed', error);
    }
  }
  return null;
}

export default async function scrapeCCUrl(url: string): Promise<string | null> {
  console.log(`Starting scrapeCCUrl for: ${url}`);
  if (typeof window !== 'undefined') {
    throw new Error('scrapeCCUrl can only be run in a Node.js environment');
  }

  console.log(`Fetching URL: ${url}`);
  const html = await fetchUpstreamText(url);
  console.log(`HTML length: ${html.length} characters`);

  const today = getTodayInHST();
  const todayLabel = formatDateParts(today);
  console.log(
    `[scrapeCCUrl] Current week (HST): ${todayLabel} (${new Date(today.year, today.month, today.day).toDateString()})`,
  );

  const currentMenu = await selectCurrentWeekMenu(html, today, readPdfText);
  if (!currentMenu) {
    console.warn(
      `[scrapeCCUrl] No menu matched the current week in HST (${todayLabel})`,
    );
    return null;
  }

  console.log(
    `[scrapeCCUrl] Matched current week ${todayLabel} to "${currentMenu.label}" (${currentMenu.startDate.toDateString()} – ${currentMenu.endDate.toDateString()})`,
  );
  console.log(`Current week menu found. Returning href: ${currentMenu.href}`);
  return currentMenu.href;
}

export async function scrapeCCHours(url: string): Promise<string | null> {
  console.log(`[scrapeCCHours] Starting for: ${url}`);

  if (typeof window !== 'undefined') {
    throw new Error('scrapeCCHours can only be run in a Node.js environment');
  }

  console.log('[scrapeCCHours] Fetching page HTML...');
  const html = await fetchUpstreamText(url);
  console.log(`[scrapeCCHours] HTML received, length: ${html.length} characters`);

  console.log('[scrapeCCHours] Parsing OpenChip status from HTML...');
  const result = parseOpenChipStatus(html);
  if (!result) {
    console.warn('[scrapeCCHours] Could not determine open/closed status from page');
    return null;
  }

  console.log(`[scrapeCCHours] Extracted status: "${result}"`);
  return result;
}

export async function scrapeSdxLocationHours(url: string): Promise<{
  hours: string | null;
  specialHours: SdxSpecialHours | null;
}> {
  console.log(`[scrapeSdxLocationHours] Starting for: ${url}`);

  if (typeof window !== 'undefined') {
    throw new Error('scrapeSdxLocationHours can only be run in a Node.js environment');
  }

  const html = await fetchUpstreamText(url);
  const hours = parseOpenChipStatus(html);
  const specialHours = parseSdxSpecialHours(html);

  console.log(
    `[scrapeSdxLocationHours] status="${hours}" specialHours=${specialHours ? specialHours.dateRangeLabel : 'none'}`,
  );

  return { hours, specialHours };
}
