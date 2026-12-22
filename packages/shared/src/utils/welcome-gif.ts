export const WELCOME_GIF_MAX_URL_LENGTH = 1000;

export type WelcomeGifProvider = 'tenor' | 'giphy' | 'discord' | 'direct';

export type WelcomeGifValidationResult =
  | {
      ok: true;
      url: string;
      provider: WelcomeGifProvider;
      normalizedFromShareUrl: boolean;
      isSharePage: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function isDisallowedHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || !host.includes('.')) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }
  if (host.includes(':')) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) && isPrivateOrReservedIpv4(host)) {
    return true;
  }
  return false;
}

/**
 * Validates and normalizes an HTTPS welcome GIF URL from Tenor, Giphy, Discord CDN,
 * or a direct `.gif` image host while blocking unsafe schemes, HTML/script tokens,
 * static-image conversions, and private/SSRF hostnames.
 */
export function validateWelcomeGifUrl(raw: string): WelcomeGifValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'GIF URL must be a string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Enter a GIF URL.' };
  }
  if (trimmed.length > WELCOME_GIF_MAX_URL_LENGTH) {
    return {
      ok: false,
      reason: `GIF URL must be ${WELCOME_GIF_MAX_URL_LENGTH} characters or fewer.`
    };
  }
  if (/[\s<>"'`\\\u0000-\u001f\u007f]/.test(trimmed)) {
    return {
      ok: false,
      reason: 'GIF URL contains invalid characters or whitespace.'
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Enter a valid https:// GIF URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Only secure https:// GIF URLs are allowed.'
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'GIF URLs cannot embed credentials.'
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (isDisallowedHostname(host)) {
    return {
      ok: false,
      reason: 'GIF URL must use a public HTTPS domain.'
    };
  }

  const pathname = parsed.pathname;
  const lowerPath = pathname.toLowerCase();

  if (host === 'cdn.discordapp.com' || host === 'media.discordapp.net') {
    if (!lowerPath.endsWith('.gif')) {
      return {
        ok: false,
        reason: 'Discord CDN welcome links must point to an animated .gif file.'
      };
    }
    const formatParam = parsed.searchParams.get('format')?.toLowerCase();
    if (formatParam && formatParam !== 'gif') {
      return {
        ok: false,
        reason: 'Static image format overrides are not allowed on animated GIF links.'
      };
    }
    return {
      ok: true,
      url: parsed.toString(),
      provider: 'discord',
      normalizedFromShareUrl: false,
      isSharePage: false
    };
  }

  if (/^(?:[a-z0-9-]+\.)*tenor\.com$/.test(host)) {
    if (lowerPath.endsWith('.gif')) {
      return {
        ok: true,
        url: parsed.toString(),
        provider: 'tenor',
        normalizedFromShareUrl: false,
        isSharePage: false
      };
    }
    if ((host === 'tenor.com' || host === 'www.tenor.com') && /^\/view\/[a-zA-Z0-9_-]+\/?$/.test(pathname)) {
      return {
        ok: true,
        url: `https://tenor.com${pathname.replace(/\/+$/, '')}`,
        provider: 'tenor',
        normalizedFromShareUrl: false,
        isSharePage: true
      };
    }
    return {
      ok: false,
      reason: 'Tenor links must end in .gif (media.tenor.com) or be a https://tenor.com/view/... link.'
    };
  }

  if (/^(?:[a-z0-9-]+\.)*giphy\.com$/.test(host)) {
    if (lowerPath.endsWith('.gif')) {
      return {
        ok: true,
        url: parsed.toString(),
        provider: 'giphy',
        normalizedFromShareUrl: false,
        isSharePage: false
      };
    }
    if (host === 'giphy.com' || host === 'www.giphy.com') {
      const match =
        /^\/gifs\/(?:[a-zA-Z0-9_-]*-)?([a-zA-Z0-9]{8,32})\/?$/.exec(pathname) ??
        /^\/embed\/([a-zA-Z0-9]{8,32})\/?$/.exec(pathname);
      if (match?.[1]) {
        return {
          ok: true,
          url: `https://media.giphy.com/media/${match[1]}/giphy.gif`,
          provider: 'giphy',
          normalizedFromShareUrl: true,
          isSharePage: false
        };
      }
    }
    return {
      ok: false,
      reason: 'Giphy links must point to a .gif asset or a https://giphy.com/gifs/... link.'
    };
  }

  if (lowerPath.endsWith('.gif')) {
    return {
      ok: true,
      url: parsed.toString(),
      provider: 'direct',
      normalizedFromShareUrl: false,
      isSharePage: false
    };
  }

  return {
    ok: false,
    reason: 'GIF URL must end in .gif or be a valid Tenor, Giphy, or Discord CDN GIF link.'
  };
}

export function normalizeOptionalWelcomeGifUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const result = validateWelcomeGifUrl(raw);
  return result.ok ? result.url : null;
}

export function getWelcomeGifProviderLabel(provider: WelcomeGifProvider): string {
  switch (provider) {
    case 'tenor':
      return 'Tenor GIF';
    case 'giphy':
      return 'Giphy GIF';
    case 'discord':
      return 'Discord CDN GIF';
    case 'direct':
      return 'Direct GIF';
  }
}
