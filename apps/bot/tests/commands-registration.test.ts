import { describe, expect, it, vi } from 'vitest';
import { Routes } from 'discord.js';
import { parseConfig } from '@sonora/shared';
import { registerSlashCommands, type RestPutClient } from '../src/commands.js';

describe('Discord slash command registration', () => {
  it('registers guild commands when bot is a member of allowlisted guild', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_TOKEN: 'mock.token.value',
      DISCORD_CLIENT_ID: '1581753405884334191',
      ALLOWED_GUILD_IDS: '1456935197428940855'
    });

    const putSpy = vi.fn(async () => []);
    const restClient: RestPutClient = { put: putSpy };

    const report = await registerSlashCommands(
      config,
      () => undefined,
      () => undefined,
      {
        restClient,
        memberGuildIds: new Set(['1456935197428940855'])
      }
    );

    expect(report.mode).toBe('guild');
    expect(report.registeredGuilds).toEqual(['1456935197428940855']);
    expect(report.failedGuilds).toEqual([]);
    expect(putSpy).toHaveBeenCalledWith(
      Routes.applicationGuildCommands('1581753405884334191', '1456935197428940855'),
      expect.objectContaining({ body: expect.any(Array) })
    );
  });

  it('reports Missing Access with invite URL and never falls back silently to global commands', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_TOKEN: 'mock.token.value',
      DISCORD_CLIENT_ID: '1581753405884334191',
      ALLOWED_GUILD_IDS: '1456935197428940855,1581761810439082127'
    });

    const putSpy = vi.fn(async (route: string) => {
      if (route.includes('1456935197428940855')) {
        const err = new Error('Missing Access') as Error & { status: number; code: number };
        err.status = 403;
        err.code = 50001;
        throw err;
      }
      return [];
    });

    const warnings: string[] = [];
    const report = await registerSlashCommands(
      config,
      () => undefined,
      (msg) => warnings.push(msg),
      {
        restClient: { put: putSpy }
      }
    );

    expect(report.mode).toBe('guild');
    expect(report.failedGuilds).toHaveLength(1);
    expect(report.failedGuilds[0]?.guildId).toBe('1456935197428940855');
    expect(report.failedGuilds[0]?.status).toBe(403);
    expect(report.failedGuilds[0]?.code).toBe(50001);
    expect(report.failedGuilds[0]?.reason).toContain('applications.commands');
    // Second valid guild still succeeds and global route is never called
    expect(report.registeredGuilds).toEqual(['1581761810439082127']);
    expect(putSpy).not.toHaveBeenCalledWith(
      Routes.applicationCommands('1581753405884334191'),
      expect.anything()
    );
    expect(warnings[0]).toContain('https://discord.com/oauth2/authorize');
  });
});
