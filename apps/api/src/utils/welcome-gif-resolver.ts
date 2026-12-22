import { validateWelcomeGifUrl } from '@sonora/shared';

/**
 * Validates a user-provided welcome GIF URL server-side and best-effort resolves
 * public `tenor.com/view/...` share links to direct `media.tenor.com/.../*.gif` URLs
 * via Tenor's public oEmbed endpoint so Discord embeds and previews remain animated.
 */
export async function resolveWelcomeGifUrlForSave(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const validated = validateWelcomeGifUrl(rawUrl);
  if (!validated.ok) {
    throw new Error(validated.reason);
  }

  if (validated.isSharePage && validated.provider === 'tenor') {
    try {
      const oembedEndpoint = `https://tenor.com/oembed?url=${encodeURIComponent(validated.url)}`;
      const res = await fetchImpl(oembedEndpoint, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        },
        signal: AbortSignal.timeout(3500)
      });
      if (res.ok) {
        const body = (await res.json()) as { url?: unknown };
        if (typeof body.url === 'string') {
          let directUrl = body.url;
          if (/\.(png|jpe?g)$/i.test(directUrl)) {
            directUrl = directUrl.replace(/\.(png|jpe?g)$/i, '.gif');
          }
          const directCheck = validateWelcomeGifUrl(directUrl);
          if (directCheck.ok && !directCheck.isSharePage) {
            return directCheck.url;
          }
        }
      }
    } catch {
      // Keep validated Tenor HTTPS share URL if upstream oEmbed lookup is unreachable
    }
  }

  return validated.url;
}

/**
 * Verifies that a resolved image URL responds with a valid HTTP 2xx status code
 * and an animated `image/gif` Content-Type header.
 */
export async function verifyGifContentType(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(2000)
    }).catch(() => null);

    if (res && res.ok) {
      const cType = res.headers.get('content-type')?.toLowerCase() || '';
      if (cType.includes('image/gif')) return true;
    }
  } catch {
    return false;
  }
  return false;
}
