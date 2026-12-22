import { describe, expect, it, vi } from 'vitest';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  DEFAULT_TOKEN_SHOP_CONFIG,
  parseConfig,
  type PlaybackSessionState,
  type Track
} from '@sonora/shared';
import { SpotifyMetadataResolver, parseSpotifyUrl } from '@sonora/providers';
import { ActivityType } from 'discord.js';
import { DiscordPresenceController, selectGlobalPresenceState } from '../src/presence.js';
import { matchSpotifyResourceToYouTubeMusic } from '../src/spotify-import.js';
import {
  buildAboutEmbed,
  buildAvatarPayload,
  buildBannerPayload,
  evaluateSafeMathExpression
} from '../src/general-commands.js';
import { buildNowPlayingEmbed, buildPingEmbed } from '../src/embeds.js';
import {
  executeTokenCommand,
  handleTokenComponentInteraction,
  type TokenBridgeClient
} from '../src/token-commands.js';

function makeTrack(title: string, artist: string, id = 'abc123'): Track {
  return {
    id,
    title,
    artist,
    durationMs: 240_000,
    provider: 'youtube',
    url: `https://music.youtube.com/watch?v=${id}`,
    artworkUrl: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg'
  };
}

function makeSession(
  guildId: string,
  status: PlaybackSessionState['status'],
  title: string,
  artist: string,
  updatedAt: string
): PlaybackSessionState {
  return {
    guildId,
    guildName: `Guild ${guildId}`,
    status,
    currentTrack: status === 'idle' || status === 'stopped' ? null : makeTrack(title, artist),
    queue: [],
    history: [],
    positionMs: 15_000,
    volume: 80,
    repeatMode: 'off',
    shuffle: false,
    autoplay: false,
    stayConnected247: true,
    voice: {
      guildId,
      channelId: status === 'idle' ? null : 'vc-1',
      channelName: status === 'idle' ? null : 'Lounge',
      connected: status !== 'idle',
      deafened: true,
      muted: false,
      reconnecting: false
    },
    activeProvider: 'youtube',
    lastError: null,
    updatedAt
  };
}

describe('ANU Identity, Presence, Profile, Spotify Smart Links & Token UI', () => {
  it('uses ANU identity consistently across embeds and brand constants', () => {
    expect(BRAND_NAME).toBe('Teaa~');
    expect(BRAND_TAGLINE).toBe('Where Your Community Comes Alive.');

    const config = parseConfig({ NODE_ENV: 'test', ALLOWED_GUILD_IDS: 'g1', ALLOWED_USER_IDS: 'u1' });
    const about = buildAboutEmbed(config);
    expect(about.data.title).toBe('About Teaa~');
    expect(JSON.stringify(about.toJSON())).not.toContain('SONORA');

    const np = buildNowPlayingEmbed(
      makeSession('g1', 'playing', 'After Hours', 'The Weeknd', '2026-12-01T12:00:00.000Z')
    );
    expect(np.data.author?.name).toContain('Teaa~');
    expect(JSON.stringify(np.toJSON())).toContain('After Hours');

    const ping = buildPingEmbed({
      wsPingMs: 22,
      bridgeConnected: true,
      lavalinkConnected: true,
      lavalinkNodeId: 'local-1',
      config
    });
    expect(ping.data.author?.name).toContain('Teaa~');
  });

  it('deterministically computes global Discord presence across idle, connecting, playing, paused, replacement, and multiple guilds', () => {
    expect(selectGlobalPresenceState([])).toEqual({
      status: 'online',
      activityName: 'your favourite songs',
      activityType: ActivityType.Listening
    });

    expect(selectGlobalPresenceState([], { connecting: true })).toEqual({
      status: 'idle',
      activityName: 'Connecting audio engine…',
      activityType: ActivityType.Listening
    });

    const g1Playing = makeSession('g1', 'playing', 'After Hours', 'The Weeknd', '2026-12-01T10:00:00.000Z');
    const g2PlayingNewer = makeSession('g2', 'playing', 'Midnight City', 'M83', '2026-12-01T10:05:00.000Z');
    const g3PausedNewer = makeSession('g3', 'paused', 'Blinding Lights', 'The Weeknd', '2026-12-01T10:09:00.000Z');

    // Playing always outranks paused; most recently updated playing guild wins
    expect(selectGlobalPresenceState([g1Playing, g3PausedNewer, g2PlayingNewer])).toEqual({
      status: 'online',
      activityName: 'Midnight City — M83',
      activityType: ActivityType.Listening
    });

    // When all sessions are paused, shows pause icon and idle status
    const g1Paused = makeSession('g1', 'paused', 'After Hours', 'The Weeknd', '2026-12-01T10:00:00.000Z');
    expect(selectGlobalPresenceState([g1Paused, g3PausedNewer])).toEqual({
      status: 'idle',
      activityName: '(Paused) Blinding Lights — The Weeknd',
      activityType: ActivityType.Listening
    });

    // DiscordPresenceController skips duplicate presence payloads
    const setPresence = vi.fn();
    const controller = new DiscordPresenceController({ user: { setPresence } as never });
    controller.update([g1Playing]);
    controller.update([g1Playing]); // duplicate -> skipped
    controller.update([makeSession('g1', 'playing', 'Starboy', 'The Weeknd', '2026-12-01T10:02:00.000Z')]);
    controller.update([]);
    expect(setPresence).toHaveBeenCalledTimes(3);
  });

  it('builds avatar (GIF + Global/Server views) and banner embeds cleanly without fabricating CDN URLs', () => {
    const animatedUser = {
      id: 'u-anim',
      tag: 'WeekndFan#0001',
      avatar: 'a_hash123',
      banner: 'a_banner999',
      accentColor: 0xb9a1d6,
      hexAccentColor: '#b9a1d6',
      displayAvatarURL: vi.fn((opts?: { extension?: string }) =>
        opts?.extension === 'gif'
          ? 'https://cdn.discordapp.com/avatars/u-anim/a_hash123.gif?size=4096'
          : 'https://cdn.discordapp.com/avatars/u-anim/a_hash123.png?size=4096'
      ),
      bannerURL: vi.fn(
        () => 'https://cdn.discordapp.com/banners/u-anim/a_banner999.gif?size=4096'
      )
    };
    const memberWithServerAv = {
      displayName: 'XO Host',
      avatar: 'server_hash',
      displayAvatarURL: vi.fn(() => 'https://cdn.discordapp.com/guilds/g1/users/u-anim/avatars/server_hash.png?size=4096'),
      avatarURL: vi.fn(() => 'https://cdn.discordapp.com/guilds/g1/users/u-anim/avatars/server_hash.png?size=4096')
    };

    const serverView = buildAvatarPayload(animatedUser as never, memberWithServerAv as never, 'server');
    expect(serverView.embeds[0]?.data.author?.name).toContain('Server Avatar');
    expect(serverView.embeds[0]?.data.image?.url).toContain('guilds/g1');
    const rowComponents = serverView.components[0]?.toJSON().components ?? [];
    expect(rowComponents).toHaveLength(4); // Global, Server, Open Full Size, Copy Image Link

    const globalView = buildAvatarPayload(animatedUser as never, memberWithServerAv as never, 'global');
    expect(globalView.embeds[0]?.data.image?.url).toContain('.gif');

    const withBanner = buildBannerPayload(animatedUser as never);
    expect(withBanner.embeds[0]?.data.image?.url).toContain('a_banner999.gif');
    expect(withBanner.components).toHaveLength(1);

    const noBannerUser = {
      ...animatedUser,
      banner: null,
      bannerURL: vi.fn(() => null)
    };
    const withoutBanner = buildBannerPayload(noBannerUser as never);
    expect(withoutBanner.embeds[0]?.data.image).toBeUndefined();
    expect(withoutBanner.embeds[0]?.data.description).toContain('does not have a Discord profile banner');
    expect(withoutBanner.components).toHaveLength(0);
  });

  it('evaluates safe math expressions without eval and blocks unsafe input', () => {
    expect(evaluateSafeMathExpression('(12 + 8) * 3 - sqrt(16) + 2^3')).toBe(64);
    expect(() => evaluateSafeMathExpression('process.exit(1)')).toThrow();
    expect(() => evaluateSafeMathExpression('10 / 0')).toThrow();
  });

  it('parses Spotify track/playlist/album links, resolves metadata legally, and preserves batched YTM order', async () => {
    expect(parseSpotifyUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc')?.type).toBe(
      'track'
    );
    expect(parseSpotifyUrl('https://open.spotify.com/intl-en/playlist/37i9dQZF1DXcBWIGoYBM5M')?.type).toBe(
      'playlist'
    );
    expect(parseSpotifyUrl('https://open.spotify.com/album/4yP0hdKOZPNshxUOjY0cZj')?.type).toBe('album');
    expect(parseSpotifyUrl('https://evil.example.com/track/4uLU6hMCjMI75M1A2tKUQC')).toBeNull();

    // Without API keys: track falls back to official oEmbed, while playlist/album gives honest configuration error
    const oembedFetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('oembed')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            title: 'After Hours - The Weeknd',
            author_name: 'The Weeknd',
            thumbnail_url: 'https://i.scdn.co/image/afterhours'
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const noCredResolver = new SpotifyMetadataResolver({}, oembedFetch);
    const singleTrack = await noCredResolver.resolve(
      'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
    );
    expect(singleTrack.resolutionMethod).toBe('spotify_oembed');
    expect(singleTrack.tracks[0]?.title).toBe('After Hours - The Weeknd');
    expect(singleTrack.tracks[0]?.searchQuery).toBe('After Hours - The Weeknd');

    await expect(
      noCredResolver.resolve('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
    ).rejects.toThrow('SPOTIFY_CLIENT_ID');

    // With free Web API Client Credentials: resolves full playlist + pagination cleanly
    const webApiFetch = vi.fn(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('accounts.spotify.com/api/token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'mock-oauth-tok', expires_in: 3600 })
        };
      }
      if (target.includes('/v1/playlists/37i9dQZF1DXcBWIGoYBM5M?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: '37i9dQZF1DXcBWIGoYBM5M',
            name: 'Night Drive',
            owner: { display_name: 'ANU Curator' },
            images: [{ url: 'https://i.scdn.co/image/nightdrive' }],
            tracks: {
              total: 4,
              items: [
                {
                  track: {
                    name: 'Track One',
                    duration_ms: 210_000,
                    artists: [{ name: 'Artist A' }],
                    album: { name: 'Alb A', images: [] },
                    external_urls: { spotify: 'https://open.spotify.com/track/t1' }
                  }
                },
                {
                  track: {
                    name: 'Track One', // duplicate in playlist should be skipped
                    duration_ms: 210_000,
                    artists: [{ name: 'Artist A' }],
                    album: { name: 'Alb A', images: [] },
                    external_urls: { spotify: 'https://open.spotify.com/track/t1b' }
                  }
                }
              ],
              next: 'https://api.spotify.com/v1/playlists/37i9dQZF1DXcBWIGoYBM5M/tracks?offset=2'
            }
          })
        };
      }
      if (target.includes('/playlists/37i9dQZF1DXcBWIGoYBM5M/tracks?offset=2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            total: 4,
            items: [
              {
                track: {
                  name: 'Missing Song',
                  duration_ms: 190_000,
                  artists: [{ name: 'Ghost' }],
                  external_urls: { spotify: 'https://open.spotify.com/track/t2' }
                }
              },
              {
                track: {
                  name: 'Track Three',
                  duration_ms: 200_000,
                  artists: [{ name: 'Artist C' }],
                  external_urls: { spotify: 'https://open.spotify.com/track/t3' }
                }
              }
            ],
            next: null
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const apiResolver = new SpotifyMetadataResolver(
      { clientId: 'cid', clientSecret: 'csec' },
      webApiFetch
    );
    const playlistRes = await apiResolver.resolve(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'
    );
    expect(playlistRes.resolutionMethod).toBe('spotify_web_api');
    expect(playlistRes.tracks).toHaveLength(4);

    // Batched YouTube Music matching preserves order, filters duplicates, and reports partial failures
    const progressUpdates: number[] = [];
    const matched = await matchSpotifyResourceToYouTubeMusic({
      resource: playlistRes,
      searchYouTubeMusic: async (q) => {
        if (q.includes('Missing Song')) return [];
        return [
          {
            encoded: `enc-${q}`,
            info: {
              identifier: `yt-${q}`,
              title: q.split(' - ')[0]!,
              author: q.split(' - ')[1] ?? 'Artist',
              length: 200_000,
              uri: `https://music.youtube.com/watch?v=${encodeURIComponent(q)}`,
              artworkUrl: null,
              isSeekable: true,
              isStream: false
            }
          }
        ];
      },
      onProgress: (done) => {
        progressUpdates.push(done);
      }
    });

    expect(matched.skippedDuplicates).toBe(1);
    expect(matched.matched.map((m) => m.meta.title)).toEqual(['Track One', 'Track Three']);
    expect(matched.failed.map((f) => f.title)).toEqual(['Missing Song']);
    expect(progressUpdates.length).toBeGreaterThanOrEqual(1);
  });

  it('enforces confirmation & buyer isolation for $claim and blocks non-owners on $token grant', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: 'owner-1',
      ALLOWED_USER_IDS: 'owner-1,user-1,intruder-2',
      ALLOWED_GUILD_IDS: 'g1'
    });

    let balance = 600;
    const tokenBridge: TokenBridgeClient = {
      isConnected: () => true,
      tokenOp: vi.fn(async (payload) => {
        if (
          payload.action === 'shop_info' ||
          payload.action === 'shop' ||
          payload.action === 'wallet'
        ) {
          return {
            ok: true,
            wallet: {
              userId: String(payload.userId),
              username: 'UserOne',
              balance,
              totalEarned: 600,
              totalSpent: 0,
              lastDailyClaimAt: null,
              dailyStreak: 1,
              lastListeningRewardAt: null,
              listeningDailyEarned: 0
            },
            shopConfig: DEFAULT_TOKEN_SHOP_CONFIG,
            activeGrant: null
          };
        }
        if (payload.action === 'purchase_subscription') {
          balance -= 500;
          return {
            ok: true,
            wallet: {
              userId: 'user-1',
              username: 'UserOne',
              balance,
              totalEarned: 600,
              totalSpent: 500,
              lastDailyClaimAt: null,
              dailyStreak: 1,
              lastListeningRewardAt: null,
              listeningDailyEarned: 0
            },
            grants: [],
            purchase: {
              id: 1,
              purchaseUid: String(payload.purchaseUid),
              durationKey: '1m',
              scope: 'guild',
              priceTokens: 500,
              expiresAt: '2027-01-01T00:00:00.000Z'
            }
          };
        }
        return { ok: true };
      })
    };

    const replies: Array<Record<string, unknown>> = [];
    const userObj = {
      id: 'user-1',
      username: 'UserOne',
      tag: 'UserOne#0001',
      bot: false,
      displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png'
    };
    const guildObj = { id: 'g1', name: 'Test Guild', members: { cache: new Map(), fetch: vi.fn() } };

    // $claim 1m asks for confirmation BEFORE charging any tokens
    await executeTokenCommand(
      {
        guild: guildObj as never,
        callerUser: userObj as never,
        roleIds: [],
        commandName: 'claim',
        rawArgs: '1m',
        prefix: '$'
      },
      { config, tokenBridge },
      {
        send: async (p) => {
          replies.push(p as never);
        }
      }
    );
    expect(balance).toBe(600);
    const confirmRow = (replies[0]?.components as Array<{ toJSON: () => { components: Array<{ custom_id?: string }> } }>)[0]?.toJSON();
    const confirmCustomId = confirmRow?.components[0]?.custom_id!;
    expect(confirmCustomId).toMatch(/^sonora:tok:confirm:[a-f0-9]+:1m:guild:user-1$/);

    // Intruder trying to click another user's Confirm button must be blocked
    const intruderReply = vi.fn();
    await handleTokenComponentInteraction(
      {
        customId: confirmCustomId,
        guildId: 'g1',
        guild: guildObj,
        user: { ...userObj, id: 'intruder-2' },
        member: { roles: [] },
        reply: intruderReply,
        update: vi.fn()
      } as never,
      { config, tokenBridge }
    );
    expect(intruderReply).toHaveBeenCalledTimes(1);
    expect(balance).toBe(600);

    // Original buyer clicking Confirm completes purchase atomically
    const buyerUpdate = vi.fn();
    await handleTokenComponentInteraction(
      {
        customId: confirmCustomId,
        guildId: 'g1',
        guild: guildObj,
        user: userObj,
        member: { roles: [] },
        reply: vi.fn(),
        update: buyerUpdate
      } as never,
      { config, tokenBridge }
    );
    expect(balance).toBe(100);
    expect(buyerUpdate).toHaveBeenCalledTimes(1);

    // Non-owner blocked from $token grant
    const adminBlockedReplies: Array<{ embeds: Array<{ data: { title?: string } }> }> = [];
    await executeTokenCommand(
      {
        guild: guildObj as never,
        callerUser: userObj as never,
        roleIds: [],
        commandName: 'token',
        rawArgs: 'grant @UserOne 999',
        prefix: '$'
      },
      { config, tokenBridge },
      {
        send: async (p) => {
          adminBlockedReplies.push(p as never);
        }
      }
    );
    expect(adminBlockedReplies[0]?.embeds[0]?.data.title).toBe('Owner Only');
  });
});
