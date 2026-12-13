import { NextResponse } from 'next/server';

import { resolveGatewayStatus } from '@/lib/sdxOpenStatus';
import { fetchUpstreamText } from '@/lib/upstreamFetch';

const GW_URL = 'https://uhm.sodexomyway.com/en-us/locations/gateway-cafe';

export async function GET() {
  try {
    const html = await fetchUpstreamText(GW_URL);
    const result = resolveGatewayStatus(html, new Date());
    console.log(
      `[gw-hours] Status: ${result.hours} specialHours=${result.specialHours?.dateRangeLabel ?? 'none'}`,
    );
    return NextResponse.json(result);
  } catch (error) {
    console.error('Error scraping Gateway hours:', error);
    return NextResponse.json({ hours: null, specialHours: null, closedAllDay: false });
  }
}

export const maxDuration = 30;
