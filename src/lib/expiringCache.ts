export type ExpiringCache<T> = {
  get: (key: string, now?: number) => T | undefined;
  set: (key: string, value: T, now?: number) => void;
  delete: (key: string) => void;
};

export function createExpiringCache<T>(ttlMs: number): ExpiringCache<T> {
  const entries = new Map<string, { value: T; expires: number }>();
  return {
    get(key, now = Date.now()) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expires <= now) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value, now = Date.now()) {
      entries.set(key, { value, expires: now + ttlMs });
    },
    delete(key) {
      entries.delete(key);
    },
  };
}

/** Drop a failed or empty PDF read so the next request tries again. */
export function storeResolvedPdfText(
  cache: ExpiringCache<Promise<string>>,
  href: string,
  text: string,
): string {
  if (!text.trim()) cache.delete(href);
  return text;
}

export const CC_HOURS_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=120';
