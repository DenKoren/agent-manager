import { spawnSync } from 'node:child_process';
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

/** The launchd agent that runs "agent-manager watch" at login (macOS). */
export const WATCH_LABEL = 'agent-manager.watch';

export function watchPlistPath(): string {
  return join(homedir(), 'Library', 'LaunchAgents', `${WATCH_LABEL}.plist`);
}

export function watchLogPath(): string {
  return join(homedir(), 'Library', 'Logs', 'agent-manager-watch.log');
}

function xml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The plist text. The PATH has the directory of docker; AGENT_MANAGER_* settings are kept. */
export function watchPlist(programArgs: string[], env: Record<string, string>, log: string): string {
  const strings = (items: string[]) => items.map((a) => `      <string>${xml(a)}</string>`).join('\n');
  const vars = Object.entries(env)
    .map(([k, v]) => `      <key>${xml(k)}</key>\n      <string>${xml(v)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${WATCH_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${strings(programArgs)}
    </array>
    <key>EnvironmentVariables</key>
    <dict>
${vars}
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${xml(log)}</string>
    <key>StandardErrorPath</key>
    <string>${xml(log)}</string>
  </dict>
</plist>
`;
}

function launchctl(args: string[]): { code: number; text: string } {
  const r = spawnSync('launchctl', args, { encoding: 'utf8' });
  return { code: r.status ?? 1, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

/** Write the launchd agent and load it. Returns the plist path. */
export async function installWatch(extraArgs: string[]): Promise<string> {
  const docker = spawnSync('/bin/sh', ['-c', 'command -v docker'], { encoding: 'utf8' }).stdout.trim();
  const dirs = [docker ? dirname(docker) : '', '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin'];
  const env: Record<string, string> = { PATH: [...new Set(dirs.filter(Boolean))].join(':') };
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith('AGENT_MANAGER_') && v) env[k] = v;
  const main = await realpath(process.argv[1] ?? '');
  const plist = watchPlistPath();
  await mkdir(dirname(plist), { recursive: true });
  await mkdir(dirname(watchLogPath()), { recursive: true });
  await writeFile(plist, watchPlist([process.execPath, main, 'watch', ...extraArgs], env, watchLogPath()));
  const domain = `gui/${userInfo().uid}`;
  launchctl(['bootout', `${domain}/${WATCH_LABEL}`]);
  const r = launchctl(['bootstrap', domain, plist]);
  if (r.code !== 0) throw new Error(`launchctl bootstrap failed: ${r.text}`);
  return plist;
}

/** Unload the launchd agent and remove its file. */
export async function uninstallWatch(): Promise<string> {
  launchctl(['bootout', `gui/${userInfo().uid}/${WATCH_LABEL}`]);
  await rm(watchPlistPath(), { force: true });
  return watchPlistPath();
}
