import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import type { Config } from './types.js';

export const CONFIG_FILE = 'keep-this.config.json';
export const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

export function loadConfig(): Config {
  if (!existsSync(CONFIG_FILE)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) as Config;
  } catch (e) {
    throw new Error(`${CONFIG_FILE}: ${(e as Error).message}`);
  }
}

export function saveConfig(cfg: Config): void {
  writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n');
}

async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

/**
 * Make sure the app is up. If it already is, reuse it (so a server you started by
 * hand — e.g. the demo with "Break the intro" switched on — is what gets checked).
 * Otherwise start `webServer.command` and stop it afterwards.
 */
export async function ensureServer(cfg: Config, baseURL: string): Promise<() => Promise<void>> {
  const url = cfg.webServer?.url ?? baseURL;
  if (await reachable(url)) return async () => {};
  if (!cfg.webServer?.command) {
    throw new Error(
      `${baseURL} is not reachable. Start your app, or add "webServer": { "command": "npm run dev" } to ${CONFIG_FILE}.`,
    );
  }
  const child = spawn(cfg.webServer.command, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout?.on('data', (d) => (log += d));
  child.stderr?.on('data', (d) => (log += d));
  const timeout = cfg.webServer.timeout ?? 60_000;
  const start = Date.now();
  while (!(await reachable(url))) {
    if (child.exitCode !== null) throw new Error(`webServer command exited early (${child.exitCode}):\n${log}`);
    if (Date.now() - start > timeout) {
      child.kill();
      throw new Error(`webServer did not answer at ${url} within ${timeout / 1000}s:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    if (process.platform === 'win32' && child.pid) {
      // The shell wraps the command; kill the whole tree and wait for it.
      await new Promise<void>((r) =>
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', () => r()),
      );
    } else {
      child.kill('SIGTERM');
    }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  };
}
