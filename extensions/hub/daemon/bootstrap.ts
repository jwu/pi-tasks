import { execFileSync, spawn } from 'node:child_process';
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { hasRequiredCapabilities, type DaemonInfo } from '../protocol.ts';
import { atomicWrite, readJson, stateHome } from './store.ts';

type ProbeResult =
  | { status: 'ready'; info: DaemonInfo }
  | { status: 'outdated'; info: DaemonInfo }
  | { status: 'none' };

async function probeDetailed(home: string): Promise<ProbeResult> {
  try {
    const info = readJson<DaemonInfo>(join(home, 'daemon.json'));
    if (!info || info.version !== 1 || info.localUrl !== `http://127.0.0.1:${info.port}`)
      return { status: 'none' };
    const response = await fetch(`${info.localUrl}/api/health`, {
      signal: AbortSignal.timeout(800),
      redirect: 'error',
    });
    if (!response.ok) return { status: 'none' };
    const health = await response.json();
    if (health.version !== 1 || health.pid !== info.pid || health.startedAt !== info.startedAt)
      return { status: 'none' };
    if (hasRequiredCapabilities(health.capabilities)) return { status: 'ready', info };
    return { status: 'outdated', info };
  } catch {
    /* First use, stale metadata, or an unavailable daemon. */
    return { status: 'none' };
  }
}

export async function probe(home: string) {
  const result = await probeDetailed(home);
  return result.status === 'ready' ? result.info : undefined;
}

function exclusive(file: string) {
  try {
    const fd = openSync(file, 'wx', 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  }
}

function reapDeadOwner(file: string) {
  try {
    const observed = statSync(file);
    const raw = readFileSync(file, 'utf8');
    let pid: number | undefined;
    try {
      pid = JSON.parse(raw).pid;
    } catch {
      /* A writer may still be filling the file. */
    }
    if (pid && Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return;
      }
    } else if (Date.now() - observed.mtimeMs < 3000) return;
    // Serialize reclamation so a late contender cannot unlink the next owner's lock.
    const claim = `${file}.${observed.ino}.reap`;
    if (!exclusive(claim)) return;
    try {
      const current = statSync(file);
      if (
        current.ino === observed.ino &&
        current.birthtimeMs === observed.birthtimeMs &&
        readFileSync(file, 'utf8') === raw
      ) {
        rmSync(file);
      }
    } finally {
      rmSync(claim, { force: true });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function sameDirectory(left: string, right: string): boolean {
  try {
    const a = statSync(realpathSync(left));
    const b = statSync(realpathSync(right));
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
}

function processCwd(pid: number): string | undefined {
  try {
    if (process.platform === 'linux') return realpathSync(`/proc/${pid}/cwd`);
    if (process.platform === 'darwin') {
      const out = execFileSync('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'], {
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let inTargetPid = false;
      let inCwd = false;
      for (const line of out.split('\n')) {
        if (line.startsWith('p')) {
          inTargetPid = line.slice(1) === String(pid);
          inCwd = false;
        } else if (inTargetPid && line === 'fcwd') {
          inCwd = true;
        } else if (inTargetPid && inCwd && line.startsWith('n')) {
          return line.slice(1);
        }
      }
    }
  } catch {
    /* Fail closed when process cwd cannot be verified. */
  }
  return undefined;
}

async function stopOutdatedDaemon(
  home: string,
  lock: string,
  target: DaemonInfo,
  deadline: number,
) {
  if (target.pid === process.pid || !Number.isSafeInteger(target.pid) || target.pid <= 0) return;
  const upgradeLock = `${lock}.upgrade`;
  if (!exclusive(upgradeLock)) {
    reapDeadOwner(upgradeLock);
    return;
  }
  try {
    const current = await probeDetailed(home);
    if (
      current.status !== 'outdated' ||
      current.info.pid !== target.pid ||
      current.info.startedAt !== target.startedAt
    ) {
      return;
    }
    const lockOwner = readJson<{ pid?: number }>(lock);
    if (lockOwner?.pid !== target.pid) {
      throw new Error(
        `Refusing to restart outdated UI Hub PID ${target.pid}: ${lock} is not owned by that process. Check ${home} for stale or copied daemon metadata.`,
      );
    }
    const runningCwd = processCwd(target.pid);
    if (!runningCwd || !sameDirectory(runningCwd, home)) {
      throw new Error(
        `Refusing to restart outdated UI Hub PID ${target.pid}: process working directory could not be verified as ${home}. Stop the outdated daemon manually if you intend to upgrade it.`,
      );
    }
    // Preserve the running daemon's bindHost before restarting so an upgrading client
    // without PI_TASKS_WEB_HOST cannot widen a local-only daemon onto the LAN.
    const configPath = join(home, 'config.json');
    const existingConfig = readJson<{ preferredPort?: number; bindHost?: string }>(configPath);
    atomicWrite(configPath, {
      preferredPort: existingConfig?.preferredPort ?? target.port,
      bindHost: target.bindHost,
    });
    try {
      process.kill(target.pid, 'SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
    const stopDeadline = Math.min(deadline, Date.now() + 4000);
    while (Date.now() < stopDeadline) {
      try {
        process.kill(target.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') break;
      }
      await delay(50);
    }
    reapDeadOwner(lock);
  } finally {
    if (readJson<{ pid: number }>(upgradeLock)?.pid === process.pid)
      rmSync(upgradeLock, { force: true });
  }
}

export async function ensureDaemon(): Promise<DaemonInfo> {
  const home = stateHome();
  const lock = join(home, 'daemon.lock');
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const probed = await probeDetailed(home);
    if (probed.status === 'ready') return probed.info;
    if (probed.status === 'outdated') {
      await stopOutdatedDaemon(home, lock, probed.info, deadline);
      await delay(75);
      continue;
    }
    if (!exclusive(lock)) {
      reapDeadOwner(lock);
      await delay(75);
      continue;
    }
    try {
      const attached = await probe(home);
      if (attached) return attached;
      const entry = fileURLToPath(new URL('./main.mjs', import.meta.url));
      const child = spawn(process.execPath, [entry], {
        detached: true,
        stdio: 'ignore',
        cwd: home,
        env: { ...process.env, PI_TASKS_WEB_HOME: home },
      });
      let failure: Error | undefined;
      child.once('error', (error) => {
        failure = error;
      });
      child.unref();
      // Retain ownership through the daemon lifetime. A slow health probe must
      // never give another process permission to write the same snapshots.
      try {
        if (child.pid) atomicWrite(lock, { pid: child.pid, createdAt: Date.now() });
      } catch (error) {
        child.kill();
        throw error;
      }
      while (Date.now() < deadline) {
        await delay(60);
        if (failure) throw failure;
        if (child.exitCode !== null || child.signalCode)
          throw new Error(`UI Hub failed to start. Check the host, port and ${home}.`);
        const ready = await probe(home);
        if (ready && ready.pid === child.pid) return ready;
      }
      child.kill();
    } finally {
      if (readJson<{ pid: number }>(lock)?.pid === process.pid) rmSync(lock, { force: true });
    }
  }
  throw new Error(`Timed out waiting for UI Hub in ${home}`);
}
