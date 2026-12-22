import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import {
  LavalinkConnectionSupervisor,
  probeLavalinkServer
} from '../src/lavalink-supervisor.js';

describe('Lavalink pre-flight probe and reconnection supervisor', () => {
  it('handles Lavalink unavailable at startup then becoming available', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      LAVALINK_HOST: '127.0.0.1',
      LAVALINK_PORT: '2333',
      LAVALINK_PASSWORD: 'test-secret-password'
    });

    let serverUp = false;
    let connected = false;
    const ensureNodeAndConnect = vi.fn(async () => {
      connected = true;
    });
    const logs: string[] = [];
    const warns: string[] = [];

    const mockFetch = async () => {
      if (!serverUp) {
        throw new Error('connect ECONNREFUSED 127.0.0.1:2333');
      }
      return new Response(
        JSON.stringify({
          version: { semver: '4.3.0' },
          sourceManagers: ['soundcloud', 'bandcamp', 'local', 'http']
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const supervisor = new LavalinkConnectionSupervisor(
      config,
      {
        isConnected: () => connected,
        ensureNodeAndConnect
      },
      (msg) => logs.push(msg),
      (msg) => warns.push(msg),
      mockFetch,
      60_000
    );

    // Tick 1: Lavalink is down -> warns cleanly, does not connect
    const first = await supervisor.tick();
    expect(first?.status).toBe('unreachable');
    expect(ensureNodeAndConnect).not.toHaveBeenCalled();
    expect(warns[0]).toContain('127.0.0.1:2333');

    // Tick 2: Lavalink comes online -> connects immediately
    serverUp = true;
    const second = await supervisor.tick();
    expect(second?.status).toBe('ready');
    expect(ensureNodeAndConnect).toHaveBeenCalledTimes(1);
    expect(logs[0]).toContain('Lavalink v4.3.0 detected');

    // Disconnect & reconnect recovery
    connected = false;
    supervisor.notifyDisconnected();
    const third = await supervisor.tick();
    expect(third?.status).toBe('ready');
    expect(ensureNodeAndConnect).toHaveBeenCalledTimes(2);
    supervisor.stop();
  });

  it('reports incorrect Lavalink password without exposing the secret', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      LAVALINK_HOST: '127.0.0.1',
      LAVALINK_PORT: '2333',
      LAVALINK_PASSWORD: 'super-wrong-password-123'
    });

    const probe = await probeLavalinkServer(config, async () => {
      return new Response('Unauthorized', { status: 401 });
    });

    expect(probe.status).toBe('auth_error');
    if (probe.status === 'auth_error') {
      expect(probe.httpStatus).toBe(401);
      expect(probe.message).toContain('HTTP 401');
      expect(probe.message).not.toContain('super-wrong-password-123');
    }
  });
});
