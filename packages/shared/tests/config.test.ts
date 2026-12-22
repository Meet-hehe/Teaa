import { describe, expect, it } from 'vitest';
import {
  formatDurationMs,
  parseConfig,
  redactConfigForDisplay,
  sanitizeErrorMessage
} from '@sonora/shared';

describe('shared config & utilities', () => {
  it('parses development defaults and redacts all sensitive credentials', () => {
    const config = parseConfig({
      NODE_ENV: 'development',
      DISCORD_TOKEN: 'secret.discord.token.should_not_leak',
      DISCORD_OWNER_IDS: '111, 222, 111',
      ALLOWED_USER_IDS: '333',
      DASHBOARD_PASSCODE: 'my-private-passcode'
    });

    expect(config.discord.ownerIds).toEqual(['111', '222']);
    expect(config.discord.allowedUserIds).toEqual(['333']);

    const redacted = JSON.stringify(redactConfigForDisplay(config));
    expect(redacted).not.toContain('secret.discord.token');
    expect(redacted).not.toContain('my-private-passcode');
    expect(redacted).not.toContain(config.dashboard.sessionSecret);
  });

  it('rejects default development secrets when NODE_ENV is production', () => {
    expect(() =>
      parseConfig({
        NODE_ENV: 'production',
        DASHBOARD_PASSCODE: 'sonora-local-dev'
      })
    ).toThrow(/DASHBOARD_SESSION_SECRET|DASHBOARD_PASSCODE/);
  });

  it('formats durations and strips bearer/discord tokens from errors', () => {
    expect(formatDurationMs(0)).toBe('0:00');
    expect(formatDurationMs(185_000)).toBe('3:05');
    expect(formatDurationMs(3_723_000)).toBe('1:02:03');

    const sanitized = sanitizeErrorMessage(
      new Error('Failed with Bearer abcdef123456 and MOCK_DISCORD_TOKEN_synthetic_fixture_value_12345')
    );
    expect(sanitized).not.toContain('abcdef123456');
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('[REDACTED_TOKEN]');
  });
});
