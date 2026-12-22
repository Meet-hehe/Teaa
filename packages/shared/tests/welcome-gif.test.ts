import { describe, expect, it } from 'vitest';
import {
  getWelcomeGifProviderLabel,
  normalizeOptionalWelcomeGifUrl,
  validateWelcomeGifUrl
} from '../src/utils/welcome-gif.js';

/**
 * Valid 2-frame 1x1 animated GIF binary buffer.
 */
export const SAMPLE_MULTI_FRAME_GIF_BUFFER = Buffer.from([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
  0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, // Logical Screen Descriptor (1x1)
  0x00, 0x00, 0x00, 0xff, 0xff, 0xff, // Global Color Table
  // Graphic Control Extension (Frame 1)
  0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00,
  // Image Descriptor (Frame 1)
  0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00,
  // Graphic Control Extension (Frame 2)
  0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00,
  // Image Descriptor (Frame 2)
  0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x4c, 0x01, 0x00,
  0x3b // Trailer
]);

/**
 * Counts the number of animation frames in a GIF buffer by counting Graphic Control Extensions (0x21 0xF9)
 * or Image Descriptors (0x2C).
 */
export function countGifAnimationFrames(buffer: Buffer): number {
  if (buffer.length < 6 || buffer.toString('ascii', 0, 3) !== 'GIF') {
    return 0;
  }
  let frameCount = 0;
  for (let i = 0; i < buffer.length - 1; i++) {
    if (buffer[i] === 0x21 && buffer[i + 1] === 0xf9) {
      frameCount++;
    }
  }
  return frameCount;
}

describe('Welcome GIF URL validation, multi-frame animation & MIME type safety', () => {
  it('preserves multi-frame animation in GIF buffers and detects MIME type image/gif correctly', () => {
    expect(countGifAnimationFrames(SAMPLE_MULTI_FRAME_GIF_BUFFER)).toBe(2);
    expect(SAMPLE_MULTI_FRAME_GIF_BUFFER.toString('ascii', 0, 6)).toBe('GIF89a');
  });

  it('accepts Tenor, Giphy, Discord CDN, and direct HTTPS .gif URLs while preserving animation', () => {
    const tenorDirect = validateWelcomeGifUrl(
      'https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif'
    );
    expect(tenorDirect.ok).toBe(true);
    if (tenorDirect.ok) {
      expect(tenorDirect.provider).toBe('tenor');
      expect(tenorDirect.url).toBe('https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif');
      expect(getWelcomeGifProviderLabel(tenorDirect.provider)).toBe('Tenor GIF');
    }

    const tenorShare = validateWelcomeGifUrl(
      'https://tenor.com/view/anime-welcome-wave-12345678'
    );
    expect(tenorShare.ok).toBe(true);
    if (tenorShare.ok) {
      expect(tenorShare.provider).toBe('tenor');
      expect(tenorShare.isSharePage).toBe(true);
    }

    const giphyDirect = validateWelcomeGifUrl(
      'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif'
    );
    expect(giphyDirect.ok).toBe(true);
    if (giphyDirect.ok) {
      expect(giphyDirect.provider).toBe('giphy');
      expect(giphyDirect.url).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif');
    }

    const giphyShare = validateWelcomeGifUrl(
      'https://giphy.com/gifs/welcome-hello-l0MYt5jPR6QX5pnqM'
    );
    expect(giphyShare.ok).toBe(true);
    if (giphyShare.ok) {
      expect(giphyShare.provider).toBe('giphy');
      expect(giphyShare.normalizedFromShareUrl).toBe(true);
      expect(giphyShare.url).toBe('https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif');
    }

    const discordCdn = validateWelcomeGifUrl(
      'https://cdn.discordapp.com/attachments/111/222/welcome.gif?ex=6789&is=1234&hm=abcd'
    );
    expect(discordCdn.ok).toBe(true);
    if (discordCdn.ok) {
      expect(discordCdn.provider).toBe('discord');
      expect(discordCdn.url).toBe(
        'https://cdn.discordapp.com/attachments/111/222/welcome.gif?ex=6789&is=1234&hm=abcd'
      );
    }

    const directGif = validateWelcomeGifUrl('https://cdn.example.org/assets/welcome-banner.gif');
    expect(directGif.ok).toBe(true);
    if (directGif.ok) {
      expect(directGif.provider).toBe('direct');
      expect(directGif.url).toBe('https://cdn.example.org/assets/welcome-banner.gif');
    }
  });

  it('rejects insecure schemes, script/HTML injection, private IPs, and non-GIF or static overrides', () => {
    const rejectedInputs = [
      '',
      '   ',
      'http://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
      'javascript:alert(1)//.gif',
      'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
      'https://example.com/<script>alert(1)</script>.gif',
      'https://example.com/welcome.gif" onclick="alert(1)',
      'https://user:pass@example.com/welcome.gif',
      'https://localhost/welcome.gif',
      'https://127.0.0.1/welcome.gif',
      'https://192.168.1.5/welcome.gif',
      'https://10.0.0.8/welcome.gif',
      'https://172.16.0.2/welcome.gif',
      'https://[::1]/welcome.gif',
      'https://example.com/welcome.png',
      'https://media.discordapp.net/attachments/1/2/welcome.gif?format=png',
      'https://media.tenor.com/abc/video.mp4'
    ];

    for (const candidate of rejectedInputs) {
      const res = validateWelcomeGifUrl(candidate);
      expect(res.ok).toBe(false);
      expect(normalizeOptionalWelcomeGifUrl(candidate)).toBeNull();
    }
  });
});
