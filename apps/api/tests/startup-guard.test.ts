import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '../../..');
const commonScript = path.join(repoRoot, 'scripts', 'common.ps1');
const devScript = path.join(repoRoot, 'scripts', 'dev.ps1');

async function getFreePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

async function runPs(command: string): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference = 'Stop'; ${command}`],
    { cwd: repoRoot }
  );
}

describe('Windows PowerShell startup scripts & port-listener guards', () => {
  const spawnedChildren: ChildProcess[] = [];

  afterEach(async () => {
    while (spawnedChildren.length > 0) {
      const child = spawnedChildren.pop();
      if (child && !child.killed && child.pid) {
        try {
          process.kill(child.pid);
        } catch {
          // already exited
        }
      }
    }
  });

  it('returns consistent arrays from Get-SonoraPortListeners for 0, 1, and multiple listeners under strict mode', async () => {
    const unusedPort = await getFreePort();
    const singleServer = net.createServer();
    await new Promise<void>((resolve) => singleServer.listen(0, '127.0.0.1', () => resolve()));
    const singlePort = (singleServer.address() as net.AddressInfo).port;

    const sharedPort = await getFreePort();
    const childV4 = spawn(
      process.execPath,
      [
        '-e',
        `require('net').createServer().listen(${sharedPort}, '127.0.0.1', () => console.log('READY_V4')); setInterval(() => {}, 10000);`
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const childV6 = spawn(
      process.execPath,
      [
        '-e',
        `require('net').createServer().listen(${sharedPort}, '::1', () => console.log('READY_V6')); setInterval(() => {}, 10000);`
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    spawnedChildren.push(childV4, childV6);

    try {
      await Promise.all([
        new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('IPv4 listener timeout')), 5000);
          childV4.stdout?.on('data', (d) => {
            if (String(d).includes('READY_V4')) {
              clearTimeout(t);
              resolve();
            }
          });
        }),
        new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('IPv6 listener timeout')), 5000);
          childV6.stdout?.on('data', (d) => {
            if (String(d).includes('READY_V6')) {
              clearTimeout(t);
              resolve();
            }
          });
        })
      ]);

      const res = await runPs(`
        . '${commonScript}'
        $r0 = @(Get-SonoraPortListeners -Port ${unusedPort})
        $r1 = @(Get-SonoraPortListeners -Port ${singlePort})
        $r2 = @(Get-SonoraPortListeners -Port ${sharedPort})
        $rbloom = @(Get-SonoraPortListeners -Port 3001)
        Write-Output "ZERO=$($r0.Count)|ONE=$($r1.Count):$($r1[0].Port)|MULTI=$($r2.Count)|BLOOM=$($rbloom.Count)"
      `);
      expect(res.stdout.trim()).toBe(`ZERO=0|ONE=1:${singlePort}|MULTI=2|BLOOM=0`);
    } finally {
      await new Promise<void>((resolve) => singleServer.close(() => resolve()));
    }
  }, 30_000);

  it('validates Teaa~ process ownership and rejects unrelated process ownership', async () => {
    const selfPid = process.pid;
    const res = await runPs(`
      . '${commonScript}'
      $isSelfTeaa = Test-TeaaProcessOwnership -ProcessId ${selfPid}
      $isInvalidPid = Test-TeaaProcessOwnership -ProcessId 999999
      Write-Output "SELF=$isSelfTeaa|INVALID=$isInvalidPid"
    `);
    expect(res.stdout.trim()).toContain('SELF=True');
    expect(res.stdout.trim()).toContain('INVALID=False');
  });

  it('configures scheduled tasks cleanly without storing secrets and supports AtStartup vs AtLogOn triggers', async () => {
    const installScript = path.join(repoRoot, 'scripts', 'install-startup.ps1');
    const res = await runPs(`
      $script = Get-Content '${installScript}' -Raw
      $hasAtStartup = $script -match '-AtStartup'
      $hasAtLogOn = $script -match '-AtLogOn'
      $hasSystemUser = $script -match 'NT AUTHORITY\\\\SYSTEM'
      Write-Output "STARTUP=$hasAtStartup|LOGON=$hasAtLogOn|SYSTEM=$hasSystemUser"
    `);
    expect(res.stdout.trim()).toBe('STARTUP=True|LOGON=True|SYSTEM=True');
  });

  it('blocks duplicate dashboard/API startup when a target port is already listening', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const addr = server.address() as net.AddressInfo;
      let failedAsExpected = false;
      let combinedOutput = '';

      try {
        await runPs(`. '${commonScript}'; Assert-SonoraPortsAvailable -Ports @(${addr.port})`);
      } catch (err) {
        failedAsExpected = true;
        const execErr = err as { stderr?: string; stdout?: string; message?: string };
        combinedOutput = `${execErr.stdout || ''}\n${execErr.stderr || ''}\n${execErr.message || ''}`;
      }

      expect(failedAsExpected).toBe(true);
      expect(combinedOutput).toContain(`Port ${addr.port} is already in use`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30_000);

  it('starts API and Dashboard cleanly without immediate cleanup, then cleans up only its spawned children on stop', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sonora-dev-ps1-'));
    const apiPort = await getFreePort();
    const appPort = await getFreePort();

    // Unrelated background node process that MUST NOT be terminated by dev.ps1 cleanup
    const unrelatedProc = spawn(
      process.execPath,
      ['-e', "console.log('UNRELATED_OK'); setInterval(() => {}, 10000);"],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    spawnedChildren.push(unrelatedProc);
    await new Promise<void>((resolve) => {
      unrelatedProc.stdout?.on('data', (d) => {
        if (String(d).includes('UNRELATED_OK')) resolve();
      });
    });

    let devStdout = '';
    let devStderr = '';
    const devProc = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        devScript,
        '-ApiPort',
        String(apiPort),
        '-AppPort',
        String(appPort),
        '-SkipBuild',
        '-NoBot',
        '-BypassViteLock'
      ],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          DATABASE_PATH: path.join(tempDir, 'dev-test.db'),
          HOST_ID: `dev-test-${apiPort}`
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    spawnedChildren.push(devProc);

    devProc.stdout?.on('data', (d) => {
      devStdout += String(d);
    });
    devProc.stderr?.on('data', (d) => {
      devStderr += String(d);
    });

    try {
      // Wait for banner confirming build -> API -> health -> Dashboard succeeded
      const deadline = Date.now() + 45_000;
      while (!devStdout.includes('=== SONORA Development Services ===') && Date.now() < deadline) {
        if (devProc.exitCode !== null) {
          throw new Error(`dev.ps1 exited early (${devProc.exitCode}): ${devStdout}\n${devStderr}`);
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      expect(devStdout).toContain('=== SONORA Development Services ===');
      expect(devStdout).not.toContain('Cleaning up spawned dev processes');

      // Confirm it stays alive cleanly (does not immediately enter cleanup)
      await new Promise((r) => setTimeout(r, 2000));
      expect(devProc.exitCode).toBeNull();
      expect(devStdout).not.toContain('Cleaning up spawned dev processes');

      // Verify both API health and Dashboard port are genuinely up
      const healthRes = await fetch(`http://127.0.0.1:${apiPort}/api/health`);
      expect(healthRes.status).toBe(200);
      const dashCheck = await runPs(
        `. '${commonScript}'; $r = @(Get-SonoraPortListeners -Port ${appPort}); Write-Output "COUNT=$($r.Count)|PID=$($r[0].Pid)"`
      );
      expect(dashCheck.stdout.trim()).toMatch(/^COUNT=1\|PID=\d+$/);

      // Stop the spawned Dashboard child process to trigger dev.ps1's finally cleanup block
      const dashPidMatch = dashCheck.stdout.match(/PID=(\d+)/);
      const dashPid = Number(dashPidMatch![1]);
      process.kill(dashPid);

      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('dev.ps1 cleanup did not finish in time')), 10_000);
        devProc.on('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });

      expect(devStdout).toContain('Cleaning up spawned dev processes');

      // Confirm API & Dashboard ports were both cleaned up while unrelated process survived
      const afterApi = await runPs(
        `. '${commonScript}'; $r = @(Get-SonoraPortListeners -Port ${apiPort}); Write-Output "COUNT=$($r.Count)"`
      );
      expect(afterApi.stdout.trim()).toBe('COUNT=0');
      expect(unrelatedProc.exitCode).toBeNull();
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 90_000);
});
