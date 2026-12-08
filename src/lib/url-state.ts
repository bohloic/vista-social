/**
 * Pure helper: validates a raw string against an allowlist and returns fallback if invalid.
 */
export function sanitizeAllowedValue<T extends string>(
  raw: string | null | undefined,
  allowed: readonly T[],
  fallback: T
): T {
  if (!raw) return fallback;
  const cleaned = String(raw).trim();
  return (allowed as readonly string[]).includes(cleaned) ? (cleaned as T) : fallback;
}

/**
 * Pure helper: safely merges query parameter updates onto a relative or full URL string.
 * Removes keys whose value is null/undefined/''.
 */
export function buildUrlWithParams(
  currentUrl: string,
  updates: Record<string, string | null | undefined>
): string {
  const isAbsolute = /^https?:\/\//i.test(currentUrl);
  const url = new URL(currentUrl, isAbsolute ? undefined : 'http://localhost');
  for (const [key, val] of Object.entries(updates)) {
    if (val === null || val === undefined || val === '') {
      url.searchParams.delete(key);
    } else {
      url.searchParams.set(key, val);
    }
  }
  return isAbsolute ? url.toString() : `${url.pathname}${url.search}${url.hash}`;
}
