import { installWatch, uninstallWatch, watchLogPath } from '../launchd.js';
import { defineCommand } from '../spec.js';

export default defineCommand({
  path: ['watch'],
  summary: 'Keep all agents ready: restore them when Docker starts, and set up new workload containers',
  description:
    'Wait for Docker (OrbStack), restore all agents (drop zones, mounts, networks), then follow the container ' +
    'starts: for each new container of an agent, check its zone mount and make its same-path links. It runs ' +
    'until it is stopped, and restores the agents again when Docker restarts.\n' +
    'Containers that started before their zone (for example, after a restart) cannot see the mounts. ' +
    'With --remove-stale, such containers are removed (Hermes makes new ones) or, for containers of this ' +
    'tool, restarted.\n' +
    `With --install, run it at login with launchd (macOS); the log is ${watchLogPath()}.`,
  options: [
    { flags: '--remove-stale', description: 'remove (or restart) containers that started before their zone' },
    { flags: '--install', description: 'run "watch" (with the given flags) at login with launchd' },
    { flags: '--uninstall', description: 'stop the launchd agent and remove it' },
  ],
  examples: [
    'agent-manager watch',
    'agent-manager watch --remove-stale --install',
    'agent-manager watch --uninstall',
  ],
  async run(ctx, _args, opts) {
    if (opts.uninstall === true) {
      ctx.output.stdout(`Removed ${await uninstallWatch()}\n`);
      return 0;
    }
    const flags = opts.removeStale === true ? ['--remove-stale'] : [];
    if (opts.install === true) {
      const plist = await installWatch(flags);
      ctx.output.stdout(`Installed ${plist}. "watch" runs now and at each login. Log: ${watchLogPath()}\n`);
      return 0;
    }
    const stop = new AbortController();
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
    await ctx.toolkit().watchAgents({
      ...(opts.removeStale === true ? { removeStale: true } : {}),
      log: (line) => ctx.output.stdout(`${new Date().toISOString()} ${line}\n`),
      signal: stop.signal,
    });
    return 0;
  },
});
