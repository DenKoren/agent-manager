import type { AgentProbe, OracleHarness } from '../../src/index.js';
import { StubManager, StubWorld } from './stub-world.js';

const ROOT = '/mnt/dyn';

export function makeStubHarness(): OracleHarness {
  const world = new StubWorld();
  const manager = new StubManager(world);
  let counter = 0;
  let nextPort = 20000;

  const probe = (agent: string): AgentProbe => ({
    mountRoot: ROOT,
    async readFile(path) {
      const f = manager.resolveFile(agent, path, ROOT);
      return f ? (world.hostFiles.get(f.hostPath) ?? null) : null;
    },
    async writeFile(path, content) {
      const f = manager.resolveFile(agent, path, ROOT);
      if (!f || f.readOnly) return false;
      world.hostFiles.set(f.hostPath, content);
      return true;
    },
    async tcpRequest(host, port) {
      return manager.tcp(agent, host, port);
    },
    async webReachable(domain) {
      return manager.web(agent, domain);
    },
    async httpGet(url) {
      return manager.httpGet(agent, url);
    },
  });

  return {
    manager,
    agentName: (label) => `${label}-${++counter}`,
    async makeHostDir(files) {
      const dir = `/host/dir-${++counter}`;
      world.hostDirs.add(dir);
      for (const [name, content] of Object.entries(files)) world.hostFiles.set(`${dir}/${name}`, content);
      return dir;
    },
    async readHostFile(path) {
      return world.hostFiles.get(path) ?? null;
    },
    async removeHostDir(path) {
      world.hostDirs.delete(path);
      for (const key of [...world.hostFiles.keys()])
        if (key.startsWith(`${path}/`)) world.hostFiles.delete(key);
    },
    async startHostService(reply) {
      const port = nextPort++;
      world.hostServices.set(port, reply);
      return { port };
    },
    async startWorkload(agent) {
      await manager.getAgent({ name: agent });
      const w = world.workloads.get(agent);
      if (w) w.running = true;
      else world.workloads.set(agent, { running: true, networks: new Set() });
      return probe(agent);
    },
    async startWorkloadService(agent, reply) {
      const port = nextPort++;
      world.workloadServices.set(agent, { agent, port, reply });
      return { host: agent, port };
    },
    async stopWorkload(agent) {
      const w = world.workloads.get(agent);
      if (w) w.running = false;
    },
    async removeWorkload(agent) {
      world.workloads.delete(agent);
    },
    async restartHost() {
      world.restart();
    },
    web: { allowed: 'allowed.example', denied: 'denied.example' },
    hostWeb: {
      async start() {
        return { port: nextPort++ };
      },
      names: world.hostNames,
    },
    networks: {
      async create() {
        const name = `net-${++counter}`;
        world.networks.set(name, new Map());
        return name;
      },
      async startService(network, reply) {
        const host = `svc-${++counter}`;
        const port = nextPort++;
        world.networks.get(network)?.set(host, { port, reply });
        return { host, port };
      },
    },
    async dispose() {},
  };
}
