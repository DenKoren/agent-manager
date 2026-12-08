import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentProbe, OracleHarness } from '@agent-manager/contract';
import {
  agentMountTarget,
  type Context,
  createContext,
  createToolkit,
  DEFAULT_HELPER_IMAGE,
  type Toolkit,
} from '../../src/index.js';

/** Image of the test workload: Alpine with curl (busybox has nc). */
export const PROBE_IMAGE = 'agent-manager-test-probe:2';

/** A separate prefix, VM root and state directory, so that tests do not touch real agents. */
export async function makeTestContext(): Promise<{ ctx: Context; toolkit: Toolkit; stateDir: string }> {
  const stateDir = await mkdtemp(join(tmpdir(), 'agm-test-state-'));
  const ctx = createContext({
    env: {},
    config: { stateDir, vmRoot: '/srv/agent-manager-test', prefix: 'agmt' },
  });
  return { ctx, toolkit: createToolkit(ctx), stateDir };
}

export async function ensureProbeImage(ctx: Context): Promise<void> {
  if (await ctx.docker.imageExists(PROBE_IMAGE)) return;
  await ctx.docker.build(PROBE_IMAGE, `FROM ${DEFAULT_HELPER_IMAGE}\nRUN apk add --no-cache curl socat\n`);
}

export function dockerProbe(ctx: Context, agent: string, mountRoot = ctx.config.mountTarget): AgentProbe {
  const sh = (script: string, ...args: string[]) =>
    ctx.docker.exec(agent, ['sh', '-c', script, 'sh', ...args]);
  return {
    mountRoot,
    async readFile(path) {
      const r = await sh('cat "$1"', path);
      return r.code === 0 ? r.stdout : null;
    },
    async writeFile(path, content) {
      return (await sh('printf %s "$2" > "$1"', path, content)).code === 0;
    },
    async tcpRequest(host, port) {
      const r = await sh('nc -w 3 "$1" "$2" </dev/null', host, String(port));
      const out = r.stdout.trim();
      return out === '' ? null : out;
    },
    async httpGet(url) {
      const r = await sh('curl -sS -f -m 8 "$1"', url);
      return r.code === 0 ? r.stdout : null;
    },
    async webReachable(domain) {
      const r = await sh('curl -sS -m 10 -o /dev/null -w "%{http_code}" "https://$1/"', domain);
      return r.code === 0 && r.stdout.trim() !== '000';
    },
  };
}

export async function makeDockerHarness(): Promise<OracleHarness> {
  const { ctx, toolkit, stateDir } = await makeTestContext();
  await ctx.docker.ping();
  await ensureProbeImage(ctx);
  await ctx.images.ensureNetImage();

  const run = Math.random().toString(36).slice(2, 7);
  const dirs: string[] = [];
  const servers: Server[] = [];
  const networks: string[] = [];
  const serviceContainers: string[] = [];
  const workloads = new Set<string>();
  let counter = 0;

  return {
    manager: toolkit,
    agentName: (label) => `t${run}-${label}-${++counter}`,

    async makeHostDir(files) {
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'agm-test-dir-')));
      dirs.push(dir);
      for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content);
      return dir;
    },
    async readHostFile(path) {
      try {
        return await readFile(path, 'utf8');
      } catch {
        return null;
      }
    },
    async removeHostDir(path) {
      await rm(path, { recursive: true, force: true });
    },
    async startHostService(reply) {
      const server = createServer((socket) => socket.end(`${reply}\n`));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      servers.push(server);
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('no server address');
      return { port: address.port };
    },

    async startWorkload(agent) {
      const container = await ctx.docker.container(agent);
      if (container) {
        if (!container.running) await ctx.docker.start(agent);
      } else {
        const result = await toolkit.runAgent({
          name: agent,
          dockerArgs: ['-d', PROBE_IMAGE, 'sleep', 'infinity'],
        });
        if (result.exitCode !== 0) throw new Error(`docker run failed: ${result.output}`);
      }
      // The path of the drop zone in the container: the destination of its mount.
      const zone = ctx.zone.zonePath(agent);
      const destination = (await ctx.docker.container(agent))?.mounts.find(
        (m) => m.source === zone,
      )?.destination;
      const record = await ctx.state.get(agent);
      const mountRoot = destination ?? (record ? agentMountTarget(ctx, record) : ctx.config.mountTarget);
      workloads.add(agent);
      return dockerProbe(ctx, agent, mountRoot);
    },
    async startWorkloadService(agent, reply) {
      await ctx.docker.ok([
        'exec',
        '-d',
        agent,
        'socat',
        'TCP-LISTEN:7001,fork,reuseaddr',
        `SYSTEM:echo ${reply}`,
      ]);
      for (let i = 0; i < 20; i++) {
        const r = await ctx.docker.exec(agent, ['sh', '-c', 'netstat -ltn | grep -q ":7001 "']);
        if (r.code === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return { host: agent, port: 7001 };
    },
    async stopWorkload(agent) {
      await ctx.docker.stop(agent, 0);
    },
    async removeWorkload(agent) {
      await ctx.docker.remove(agent);
      workloads.delete(agent);
    },

    async restartHost() {
      // A restart stops all workloads and loses the drop zone (a tmpfs in the VM).
      // The helpers are removed too, so that only the saved state can restore access.
      for (const agent of workloads) await ctx.docker.stop(agent, 0).catch(() => {});
      const helpers = await ctx.docker.containers({ [`${ctx.config.labelPrefix}.role`]: 'forward' });
      const proxies = await ctx.docker.containers({ [`${ctx.config.labelPrefix}.role`]: 'proxy' });
      for (const c of [...helpers, ...proxies]) {
        if (c.name.startsWith(`${ctx.config.prefix}-`)) await ctx.docker.remove(c.name);
      }
      await ctx.zone.unmountRoot();
    },

    web: { allowed: 'example.com', denied: 'example.org' },
    hostWeb: {
      async start(body) {
        // Listen on all interfaces, so that the LAN address of the host is a real test too.
        const server = createHttpServer((_req, res) => res.end(body));
        await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
        servers.push(server as unknown as Server);
        return { port: (server.address() as { port: number }).port };
      },
      names: [
        'host.docker.internal',
        'host.orb.internal',
        'gateway.docker.internal',
        '0.250.250.254',
        'localhost',
        '127.0.0.1',
        ...Object.values(networkInterfaces())
          .flat()
          .filter((i) => i && i.family === 'IPv4' && !i.internal)
          .map((i) => i?.address ?? ''),
      ],
    },
    networks: {
      async create() {
        const name = `agmt-net-${run}-${++counter}`;
        await ctx.docker.createNetwork(name, { internal: true, labels: {} });
        networks.push(name);
        return name;
      },
      async startService(network, reply) {
        const name = `agmt-svc-${run}-${++counter}`;
        await ctx.docker.run({
          name,
          image: ctx.config.netImage,
          detach: true,
          network,
          command: ['socat', 'TCP-LISTEN:7000,fork,reuseaddr', `SYSTEM:echo ${reply}`],
        });
        serviceContainers.push(name);
        return { host: name, port: 7000 };
      },
    },

    async dispose() {
      for (const agent of workloads) await ctx.docker.remove(agent).catch(() => {});
      for (const record of await ctx.state.list())
        await toolkit.deleteAgent({ name: record.name }).catch(() => {});
      for (const c of serviceContainers) await ctx.docker.remove(c).catch(() => {});
      for (const n of networks) await ctx.docker.removeNetwork(n).catch(() => {});
      for (const s of servers) s.close();
      await ctx.zone.unmountRoot().catch(() => {});
      for (const d of dirs) await rm(d, { recursive: true, force: true });
      await rm(stateDir, { recursive: true, force: true });
    },
  };
}
