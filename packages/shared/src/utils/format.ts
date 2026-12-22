export const BRAND_NAME = 'Teaa~';
export const BRAND_TAGLINE = 'Where Your Community Comes Alive.';

/**
 * Formats millisecond durations as MM:SS or H:MM:SS for display.
 */
export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '0:00';
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const paddedSeconds = seconds.toString().padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

/**
 * Safely extracts an error message while stripping potential token-like substrings.
 */
export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(/MOCK_DISCORD_TOKEN_[A-Za-z0-9_]+/gi, '[REDACTED_TOKEN]')
    .replace(/[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{20,}/g, '[REDACTED_TOKEN]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
}

/**
 * Normalizes track title + artist for duplicate/repeat detection across Autoplay and search ranking.
 */
export function normalizeTrackSignature(title: string, artist: string): string {
  const cleanTitle = title
    .toLowerCase()
    .replace(/\((?:official|audio|music\s*video|lyric\s*video|visualizer|explicit|hd|4k)[^)]*\)/gi, '')
    .replace(/\[(?:official|audio|music\s*video|lyric\s*video|visualizer|explicit|hd|4k)[^\]]*\]/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const cleanArtist = artist
    .toLowerCase()
    .replace(/\s*-\s*topic$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${cleanTitle}::${cleanArtist}`;
}
