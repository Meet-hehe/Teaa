import { describe, expect, it } from 'vitest';
import { resolveWelcomeGifUrlForSave } from '../src/utils/welcome-gif-resolver.js';

describe('Server-Side Welcome GIF Resolver & Tenor Animation Fix', () => {
  it('resolves Tenor share links by mapping oEmbed .png/.jpg thumbnails to animated .gif URLs', async () => {
    // Mock fetch where Tenor oEmbed returns a .png thumbnail URL
    const mockFetch = async () =>
      ({
        ok: true,
        json: async () => ({ url: 'https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.png' })
      }) as any;

    const resolved = await resolveWelcomeGifUrlForSave(
      'https://tenor.com/view/hello-welcome-12345',
      mockFetch
    );

    // Verify .png was transformed to .gif animated URL
    expect(resolved).toBe('https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif');
    expect(resolved.endsWith('.gif')).toBe(true);
  });

  it('preserves direct .gif URLs without unnecessary network requests', async () => {
    let fetchCalled = false;
    const mockFetch = async () => {
      fetchCalled = true;
      return {} as any;
    };

    const direct = await resolveWelcomeGifUrlForSave(
      'https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif',
      mockFetch
    );

    expect(fetchCalled).toBe(false);
    expect(direct).toBe('https://media.tenor.com/m8G8x7K4pSAAAAAC/hello-welcome.gif');
  });

  it('rejects invalid or unsafe GIF URLs cleanly', async () => {
    await expect(resolveWelcomeGifUrlForSave('http://insecure.com/test.gif')).rejects.toThrow();
    await expect(resolveWelcomeGifUrlForSave('https://localhost/test.gif')).rejects.toThrow();
  });
});
