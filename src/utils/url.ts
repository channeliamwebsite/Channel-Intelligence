const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Returns a normalised absolute URL if `value` is a valid http(s) URL, otherwise
 * `undefined`. Use for every user- or data-supplied link before rendering it as
 * an `href`, so schemes such as `javascript:` or `data:` can never be clicked.
 */
export function toSafeExternalUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_PROTOCOLS.has(parsed.protocol) ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function isSafeExternalUrl(value: string | null | undefined): boolean {
  return toSafeExternalUrl(value) !== undefined;
}

export const UNSAFE_URL_MESSAGE = 'Enter a full web address starting with http:// or https://.';

/** Like `toSafeExternalUrl`, but throws for invalid input. Use where a URL is mandatory. */
export function requireSafeExternalUrl(value: string | null | undefined): string {
  const safe = toSafeExternalUrl(value);
  if (!safe) {
    throw new Error(`Invalid URL: ${UNSAFE_URL_MESSAGE}`);
  }
  return safe;
}
