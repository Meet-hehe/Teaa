import { describe, expect, it } from 'vitest';
import { LavalinkManager } from 'lavalink-client';
import { buildSlashCommandPayloads } from '../src/commands.js';
import {
  buildAutoplayMixUrl,
  buildLavalinkQueryForTrack,
  classifyPlayQuery,
  cleanYouTubeArtistName,
  extractYouTubeVideoId,
  formatLavalinkLoadError,
  isProviderEnabledOnNode,
  mapLavalinkTrackToSonora,
  pickRelatedAutoplayTrack,
  selectBestYouTubeMusicTrack,
  type AnyLavaTrack
} from '../src/lavalink-mapper.js';

function makeLavaTrack(
  identifier: string,
  title: string,
  author: string,
  duration = 210_000,
  uri = `https://www.youtube.com/watch?v=${identifier}`
): AnyLavaTrack {
  return {
    encoded: `encoded-${identifier}`,
    info: {
      identifier,
      title,
      author,
      duration,
      artworkUrl: 'https://yt3.googleusercontent.com/cover=w1000-h1000',
      uri,
      sourceName: 'youtube',
      isSeekable: true,
      isStream: false,
      isrc: null
    },
    pluginInfo: {}
  };
}

describe('YouTube Music query classification, matching & autoplay', () => {
  it('registers updated slash commands without any source selector on /play', () => {
    const payloads = buildSlashCommandPayloads();
    const names = payloads.map((c) => c.name);
    expect(names).toEqual([
      'join',
      'play',
      'pause',
      'resume',
      'skip',
      'previous',
      'stop',
      'queue',
      'volume',
      'shuffle',
      'loop',
      'autoplay',
      'eq',
      'remove',
      'clear',
      'nowplaying',
      'leave',
      'disconnect',
      'ping',
      'status',
      'help',
      'game',
      'about',
      'uptime',
      'invite',
      'support',
      'avatar',
      'banner',
      'userinfo',
      'serverinfo',
      'botinfo',
      'poll',
      'remindme',
      'settings',
      'noprefix',
      'access',
      'membercount',
      'roleinfo',
      'channelinfo',
      'emojiinfo',
      'timestamp',
      'choose',
      '8ball',
      'calculator',
      'say',
      'dm',
      'favourite',
      'history',
      'playlist',
      'wallet',
      'daily',
      'rewards',
      'leaderboard',
      'claim',
      'token',
      'mod',
      'fun',
      'notifications',
      'afk',
      'snipe',
      'editsnipe',
      'firstmessage',
      'serverstats',
      'giveaway',
      'rank',
      'rep',
      'nick',
      'nickreset',
      'welcome',
      'serverlogs',
      'goodbye',
      'reactionrole',
      'automod',
      'alias',
      'config'
    ]);

    const playCmd = payloads.find((c) => c.name === 'play');
    expect(playCmd?.options?.map((o) => o.name)).toEqual(['query']);
  });

  it('routes plain text queries to ytmsearch and accepts YouTube/YouTube Music links automatically', () => {
    expect(classifyPlayQuery('after hours by the weeknd')).toEqual({
      kind: 'lavalink',
      query: 'after hours by the weeknd',
      source: 'ytmsearch',
      provider: 'youtube'
    });

    expect(classifyPlayQuery('https://music.youtube.com/watch?v=WxYgXmZ9xh8')).toEqual({
      kind: 'lavalink',
      query: 'https://music.youtube.com/watch?v=WxYgXmZ9xh8',
      source: 'link',
      provider: 'youtube',
      isPlaylist: false
    });

    expect(classifyPlayQuery('https://youtu.be/WxYgXmZ9xh8')).toEqual({
      kind: 'lavalink',
      query: 'https://youtu.be/WxYgXmZ9xh8',
      source: 'link',
      provider: 'youtube',
      isPlaylist: false
    });

    expect(
      classifyPlayQuery('https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI')
    ).toEqual({
      kind: 'lavalink',
      query: 'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      source: 'link',
      provider: 'youtube',
      isPlaylist: true
    });
  });

  it('classifies Spotify smart links separately while rejecting unsupported audio sources and private SSRF targets', () => {
    const spotify = classifyPlayQuery('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
    expect(spotify).toEqual({
      kind: 'spotify',
      resourceType: 'track',
      spotifyId: '4uLU6hMCjMI75M1A2tKUQC',
      canonicalUrl: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
    });

    const bandcamp = classifyPlayQuery('https://c418.bandcamp.com/track/sweden');
    expect(bandcamp.kind).toBe('rejected');
    if (bandcamp.kind === 'rejected') {
      expect(bandcamp.reason).toContain('YouTube Music');
    }

    const sc = classifyPlayQuery('scsearch:The Weeknd');
    expect(sc.kind).toBe('rejected');

    const localSsrf = classifyPlayQuery('http://127.0.0.1:8080/internal.mp3');
    expect(localSsrf.kind).toBe('rejected');
  });

  it('selects best studio YouTube Music track over unsolicited live/remix/sped-up versions', () => {
    const candidates = [
      makeLavaTrack('vid11111111', 'After Hours (Sped Up)', 'Nightcore Edit', 180_000),
      makeLavaTrack('vid22222222', 'After Hours (Live at SoFi)', 'The Weeknd - Topic', 350_000),
      makeLavaTrack('WxYgXmZ9xh8', 'After Hours', 'The Weeknd - Topic', 362_000)
    ];

    const best = selectBestYouTubeMusicTrack(candidates, 'after hours by the weeknd');
    expect(best?.info.identifier).toBe('WxYgXmZ9xh8');
  });

  it('validates ytmsearch through lavalink-client against a youtube-enabled node', () => {
    const manager = new LavalinkManager({
      nodes: [
        {
          id: 'test-node',
          host: '127.0.0.1',
          port: 2333,
          authorization: 'test-password'
        }
      ],
      sendToShard: () => undefined,
      playerOptions: {
        defaultSearchPlatform: 'ytmsearch'
      }
    });

    const node = manager.nodeManager.nodes.get('test-node')!;
    node.info = {
      version: { semver: '4.3.0', major: 4, minor: 3, patch: 0, preRelease: '' },
      buildTime: 0,
      git: { branch: 'main', commit: 'abc', commitTime: 0 },
      jvm: '25.0.1',
      lavaplayer: '2.2.7',
      sourceManagers: ['youtube'],
      filters: [],
      plugins: [{ name: 'youtube-plugin', version: '1.18.2' }]
    };

    const classified = classifyPlayQuery('after hours by the weeknd');
    expect(classified.kind).toBe('lavalink');
    if (classified.kind !== 'lavalink') return;

    const transformed = manager.utils.transformQuery({
      query: classified.query,
      source: classified.source
    });
    expect(transformed.source).toBe('ytmsearch');
    expect(() =>
      manager.utils.validateQueryString(node, transformed.query, transformed.source)
    ).not.toThrow();

    expect(isProviderEnabledOnNode('youtube', ['youtube']).enabled).toBe(true);
    expect(isProviderEnabledOnNode('youtube', ['bandcamp']).enabled).toBe(false);
  });

  it('extracts video IDs, generates Radio Mix URLs, and filters out repeated Autoplay candidates', () => {
    const seed = mapLavalinkTrackToSonora(
      makeLavaTrack('WxYgXmZ9xh8', 'After Hours', 'The Weeknd - Topic', 362_000),
      {
        requesterId: 'user-1',
        requesterName: 'Owner',
        requesterAvatarUrl: 'https://cdn.discordapp.com/avatars/1/abc.png'
      }
    );

    expect(seed.artist).toBe('The Weeknd');
    expect(seed.provider).toBe('youtube');
    expect(seed.requesterAvatarUrl).toBe('https://cdn.discordapp.com/avatars/1/abc.png');
    expect(cleanYouTubeArtistName('The Weeknd - Topic')).toBe('The Weeknd');
    expect(extractYouTubeVideoId(seed)).toBe('WxYgXmZ9xh8');
    expect(buildAutoplayMixUrl(seed)).toBe(
      'https://music.youtube.com/watch?v=WxYgXmZ9xh8&list=RDWxYgXmZ9xh8'
    );

    const mixCandidates = [
      makeLavaTrack('WxYgXmZ9xh8', 'After Hours', 'The Weeknd'),
      makeLavaTrack('dup99999999', 'After Hours (Official Audio)', 'The Weeknd'),
      makeLavaTrack('peLRPSCeppI', 'Moth To A Flame', 'Swedish House Mafia', 234_000)
    ];

    const picked = pickRelatedAutoplayTrack(
      mixCandidates,
      seed,
      [seed.id],
      []
    );
    expect(picked?.info.identifier).toBe('peLRPSCeppI');
    expect(buildLavalinkQueryForTrack(seed)).toEqual({
      query: 'https://www.youtube.com/watch?v=WxYgXmZ9xh8',
      source: 'link'
    });
  });

  it('translates YouTube Lavalink errors into clear, actionable messages', () => {
    const botCheck = formatLavalinkLoadError({
      message: 'Sign in to confirm you are not a bot'
    });
    expect(botCheck).toContain('OAuth/poToken');

    const notFoundErr = formatLavalinkLoadError(
      { message: 'Something went wrong while looking up the track.', cause: 'HTTP 404 Not Found' },
      'missing song'
    );
    expect(notFoundErr).toContain('not found on YouTube Music');
  });
});
