import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MountSpec } from '@agent-manager/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContainerInfo } from '../../src/backend/docker.js';
import type { ActiveMount } from '../../src/components/drop-zone.js';
import type { ForwarderSpec, ForwarderStatus } from '../../src/components/forwarders.js';
import {
  type Context,
  createToolkit,
  forwarderSpecs,
  loadConfig,
  loadRecord,
  matchesAgent,
  newRecord,
  proxyWanted,
  StateStore,
  type Toolkit,
} from '../../src/index.js';
import { checkNames, defaultAlias } from '../../src/operations/allow-port.js';

/** A context with in-memory components. It checks the operation logic without Docker. */
function fakeContext(stateDir: string) {
  const mounts = new Map<string, ActiveMount[]>();
  const forwarders = new Map<string, ForwarderStatus[]>();
  let container: ContainerInfo | null = null;
  let labeled: ContainerInfo[] = [];
  const ctx = {
    config: loadConfig({}, { stateDir }),
    state: new StateStore(stateDir),
    zone: {
      zonePath: (a: string) => `/srv/agent-manager/${a}`,
      setup: vi.fn(async () => [] as string[]),
      ensure: vi.fn(async () => {}),
      bind: vi.fn(async (agent: string, m: MountSpec) => {
        mounts.set(agent, [...(mounts.get(agent) ?? []), { ...m }]);
      }),
      unbind: vi.fn(async (agent: string, name: string) => {
        mounts.set(
          agent,
          (mounts.get(agent) ?? []).filter((m) => m.name !== name),
        );
      }),
      list: vi.fn(async (agent: string) => mounts.get(agent) ?? []),
      remove: vi.fn(async () => {}),
      workloadSees: vi.fn(async () => true),
    },
    network: {
      name: (a: string) => `agm-${a}`,
      ensure: vi.fn(async () => ({ name: 'n', internal: true, subnets: ['10.0.0.0/24'], labels: {} })),
      remove: vi.fn(async () => {}),
      groupName: (g: string) => `agm-group-${g}`,
      ensureGroup: vi.fn(async (g: string) => ({
        name: `agm-group-${g}`,
        internal: true,
        subnets: [],
        labels: {},
      })),
      groupNetworks: vi.fn(async () => [] as string[]),
      removeGroup: vi.fn(async () => {}),
    },
    images: { ensureNetImage: vi.fn(async () => {}) },
    links: {
      link: vi.fn(async (_agent: string, _mount: MountSpec) => {}),
      unlink: vi.fn(async (_agent: string, _mount: MountSpec) => {}),
    },
    proxy: {
      url: () => 'http://agm-proxy:8888',
      name: (a: string) => `agm-${a}-proxy`,
      ensure: vi.fn(async () => {}),
      apply: vi.fn(async (_agent: string, _patterns: string[], _ports: number[]) => {}),
      remove: vi.fn(async () => {}),
    },
    forwarders: {
      list: vi.fn(async (agent: string) => forwarders.get(agent) ?? []),
      apply: vi.fn(async (agent: string, spec: ForwarderSpec) => {
        const rest = (forwarders.get(agent) ?? []).filter((f) => f.alias !== spec.alias);
        forwarders.set(agent, [...rest, { ...spec, container: `f-${spec.alias}`, running: true }]);
      }),
      remove: vi.fn(async (agent: string, alias: string) => {
        forwarders.set(
          agent,
          (forwarders.get(agent) ?? []).filter((f) => f.alias !== alias),
        );
      }),
      removeAll: vi.fn(async () => {}),
    },
    host: {
      run: vi.fn(async (_cmd: string, _env: Record<string, string>, _interactive: boolean) => ({
        code: 0,
        stdout: '',
        stderr: '',
      })),
    },
    docker: {
      container: vi.fn(async () => container),
      containers: vi.fn(async (_labels: Record<string, string>) => labeled),
      network: vi.fn(async (name: string) => ({ name, internal: true, subnets: [], labels: {} })),
      connect: vi.fn(async () => {}),
      disconnect: vi.fn(async () => {}),
      raw: vi.fn(async (_args: string[], _opts?: unknown) => ({ code: 0, stdout: '', stderr: '' })),
      start: vi.fn(async () => {
        if (container) container = { ...container, running: true };
      }),
      stop: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
  };
  return {
    ctx,
    mounts,
    forwarders,
    setContainer(c: ContainerInfo | null) {
      container = c;
    },
    setLabeled(list: ContainerInfo[]) {
      labeled = list;
    },
  };
}

let dir: string;
let hostDir: string;
let fake: ReturnType<typeof fakeContext>;
let toolkit: Toolkit;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agm-ops-'));
  hostDir = await mkdtemp(join(tmpdir(), 'agm-host-'));
  fake = fakeContext(dir);
  toolkit = createToolkit(fake.ctx as unknown as Context);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(hostDir, { recursive: true, force: true });
});

describe('shared helpers', () => {
  it('groups grants into one forwarder spec for each alias', () => {
    const r = newRecord('a');
    r.ports.push(
      { alias: 'host', port: 1, target: { host: 'localhost', port: 1 }, networks: [] },
      { alias: 'host', port: 2, target: { host: 'localhost', port: 2 }, networks: ['n'] },
      { alias: 'db', port: 3, target: { host: 'db.x', port: 3 }, networks: [] },
    );
    expect(forwarderSpecs(r).map((s) => [s.alias, s.rules.length, s.networks])).toEqual([
      ['host', 2, ['n']],
      ['db', 1, []],
    ]);
  });

  it('adds the aliases and their ports to the proxy configuration', () => {
    const r = newRecord('a');
    r.web.push('example.com');
    r.ports.push({ alias: 'mcp', port: 3000, target: { host: 'localhost', port: 3000 }, networks: [] });
    expect(proxyWanted(r)).toEqual({ patterns: ['example.com', 'mcp'], ports: [3000], internet: false });
  });

  it('chooses the default alias', () => {
    expect(defaultAlias('localhost')).toBe('host');
    expect(defaultAlias('Api.Example.com')).toBe('api');
    expect(() => defaultAlias('10.0.0.1')).toThrow(/IP address/);
  });

  it('refuses names that collide on the agent network', () => {
    const r = newRecord('agent');
    r.ports.push({ alias: 'db', port: 1, target: { host: 'pgsrv', port: 1 }, networks: [] });
    const grant = (alias: string, host: string) => ({
      alias,
      port: 9,
      target: { host, port: 9 },
      networks: [],
    });
    expect(() => checkNames(r, grant('postgres', 'postgres'), 'agm-proxy')).toThrow(
      /same as the target host/,
    );
    expect(() => checkNames(r, grant('x', 'db'), 'agm-proxy')).toThrow(/also a name on the agent network/);
    expect(() => checkNames(r, grant('pgsrv', 'localhost'), 'agm-proxy')).toThrow(/target host of a grant/);
    expect(() => checkNames(r, grant('agent', 'localhost'), 'agm-proxy')).toThrow(/agent name/);
    expect(() => checkNames(r, grant('agm-proxy', 'localhost'), 'agm-proxy')).toThrow(/reserved/);
    expect(() => checkNames(r, grant('web', 'example.com'), 'agm-proxy')).not.toThrow();
  });
});

describe('agent operations', () => {
  it('create saves a new record and fails for an existing name', async () => {
    const result = await toolkit.createAgent({ name: 'a' });
    expect(result.created).toBe(true);
    expect(await fake.ctx.state.get('a')).not.toBeNull();
    await expect(toolkit.createAgent({ name: 'a' })).rejects.toMatchObject({ code: 'AGENT_EXISTS' });
  });

  it('prepare restores missing mounts, reports lost directories and removes unknown items', async () => {
    const r = newRecord('a');
    r.mounts.push(
      { name: 'keep', hostPath: hostDir, readOnly: true },
      { name: 'lost', hostPath: '/does/not/exist', readOnly: false },
    );
    r.ports.push({ alias: 'host', port: 5, target: { host: 'localhost', port: 5 }, networks: [] });
    await fake.ctx.state.put(r);
    fake.mounts.set('a', [{ name: 'stray', hostPath: '/x', readOnly: false }]);
    fake.forwarders.set('a', [{ alias: 'old', rules: [], networks: [], container: 'f-old', running: true }]);

    const result = await toolkit.prepareAgent({ name: 'a' });

    expect(result.created).toBe(false);
    expect(result.issues.map((i) => [i.kind, i.item])).toEqual([['mount', 'lost']]);
    expect(fake.mounts.get('a')).toEqual([{ name: 'keep', hostPath: hostDir, readOnly: true }]);
    expect(fake.forwarders.get('a')?.map((f) => f.alias)).toEqual(['host']);
    expect(fake.ctx.proxy.apply).toHaveBeenCalledWith('a', ['host'], [5], false);
  });

  it('prepare does not touch a forwarder that matches the record', async () => {
    const r = newRecord('a');
    r.ports.push({ alias: 'host', port: 5, target: { host: 'localhost', port: 5 }, networks: [] });
    await fake.ctx.state.put(r);
    fake.forwarders.set('a', [
      {
        alias: 'host',
        rules: [{ port: 5, target: { host: 'localhost', port: 5 } }],
        networks: [],
        container: 'f',
        running: true,
      },
    ]);
    await toolkit.prepareAgent({ name: 'a' });
    expect(fake.ctx.forwarders.apply).not.toHaveBeenCalled();
  });

  it('delete refuses while the workload exists', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer({
      id: 'x',
      name: 'a',
      running: true,
      status: 'running',
      pid: 1,
      labels: {},
      mounts: [],
      networks: [],
    });
    await expect(toolkit.deleteAgent({ name: 'a' })).rejects.toMatchObject({ code: 'AGENT_IN_USE' });
  });
});

describe('mount operations', () => {
  it('saves a mount only after the bind succeeds', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.ctx.zone.bind.mockRejectedValueOnce(Object.assign(new Error('stale'), { code: 'WORKLOAD_STALE' }));
    await expect(toolkit.addMount({ agent: 'a', hostPath: hostDir })).rejects.toThrow('stale');
    expect((await fake.ctx.state.get('a'))?.mounts).toEqual([]);
  });

  it('refuses a workload that does not mount the drop zone', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer({
      id: 'x',
      name: 'a',
      running: true,
      status: 'running',
      pid: 1,
      labels: {},
      mounts: [],
      networks: [],
    });
    await expect(toolkit.addMount({ agent: 'a', hostPath: hostDir })).rejects.toMatchObject({
      code: 'WORKLOAD_MISCONFIGURED',
    });
  });

  it('passes the PID of a running workload, so that a stale workload is found', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer({
      id: 'x',
      name: 'a',
      running: true,
      status: 'running',
      pid: 99,
      labels: {},
      mounts: [
        { source: '/srv/agent-manager/a', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
      ],
      networks: [],
    });
    await toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'm' });
    expect(fake.ctx.zone.bind).toHaveBeenCalledWith('a', expect.objectContaining({ name: 'm' }), {
      mountTarget: '/mnt/dyn',
      workloadPid: 99,
    });
  });
});

describe('port operations', () => {
  it('repairs the runtime when the same grant is given again', async () => {
    await toolkit.createAgent({ name: 'a' });
    await toolkit.allowPort({ agent: 'a', target: { host: 'localhost', port: 5 } });
    await toolkit.allowPort({ agent: 'a', target: { host: 'localhost', port: 5 } });
    expect(fake.ctx.forwarders.apply).toHaveBeenCalledTimes(2);
    expect((await fake.ctx.state.get('a'))?.ports).toHaveLength(1);
  });

  it('does not save a grant when the forwarder fails', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.ctx.forwarders.apply.mockRejectedValueOnce(new Error('no listen'));
    await expect(toolkit.allowPort({ agent: 'a', target: { host: 'localhost', port: 5 } })).rejects.toThrow(
      'no listen',
    );
    expect((await fake.ctx.state.get('a'))?.ports).toEqual([]);
  });

  it('removes one port and keeps the forwarder for the other ports of the alias', async () => {
    await toolkit.createAgent({ name: 'a' });
    await toolkit.allowPort({ agent: 'a', target: { host: 'localhost', port: 5 } });
    await toolkit.allowPort({ agent: 'a', target: { host: 'localhost', port: 6 } });
    await toolkit.denyPort({ agent: 'a', alias: 'host', port: 5 });
    expect(fake.forwarders.get('a')?.[0]?.rules.map((r) => r.port)).toEqual([6]);
    await toolkit.denyPort({ agent: 'a', alias: 'host' });
    expect(fake.forwarders.get('a')).toEqual([]);
  });
});

describe('workload setup', () => {
  it('gives the container name, network, drop zone, proxy variables and docker run flags', async () => {
    await toolkit.createAgent({ name: 'a' });
    const setup = await toolkit.getWorkloadSetup({ name: 'a' });
    expect(setup).toMatchObject({
      containerName: 'a',
      network: 'agm-a',
      dropZone: '/srv/agent-manager/a',
      mountTarget: '/mnt/dyn',
    });
    expect(setup.env.HTTPS_PROXY).toBe('http://agm-proxy:8888');
    expect(setup.dockerRunArgs).toContain(
      'type=bind,source=/srv/agent-manager/a,target=/mnt/dyn,bind-propagation=rslave',
    );
    await expect(toolkit.getWorkloadSetup({ name: 'nope' })).rejects.toMatchObject({
      code: 'AGENT_NOT_FOUND',
    });
  });
});

describe('internet mode', () => {
  it('saves the mode and gives it to the proxy', async () => {
    await toolkit.createAgent({ name: 'a' });
    const access = await toolkit.setInternet({ agent: 'a', enabled: true });
    expect(access.internet).toBe(true);
    expect((await fake.ctx.state.get('a'))?.internet).toBe(true);
    expect(fake.ctx.proxy.apply).toHaveBeenLastCalledWith('a', [], [], true);
    await toolkit.setInternet({ agent: 'a', enabled: false });
    expect(fake.ctx.proxy.apply).toHaveBeenLastCalledWith('a', [], [], false);
  });
});

describe('guides', () => {
  it('renders the hermes guide with the names of the agent, also when it does not exist', async () => {
    const guide = await toolkit.getGuide({ topic: 'hermes', agent: 'h2' });
    const override = guide.files['docker-compose.override.yml'] ?? '';
    expect(override).toContain('network_mode: !reset null');
    expect(override).toContain('source: /srv/agent-manager/h2');
    expect(override).toContain('name: agm-h2');
    expect(override).toContain('HTTPS_PROXY=http://agm-proxy:8888');
    expect(override).toContain('HERMES_YOLO_MODE=1');
    expect(guide.sections.map((s) => s.heading)).toContain('1. Start hermes');
    await expect(toolkit.getGuide({ topic: 'nope' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect((await toolkit.listGuides()).map((g) => g.topic)).toEqual(['hermes', 'hermes-desktop']);
  });
});

describe('agent types and groups', () => {
  it('launches hermes: internet mode for a new agent, override in the state dir, compose up', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'sbm-hermes-'));
    try {
      await writeFile(join(repo, 'docker-compose.yml'), 'services: {}\n');
      const result = await toolkit.startAgent({
        type: 'hermes',
        name: 'h2',
        group: 'team',
        options: { path: repo, data: join(repo, 'data') },
      });
      expect(result.created).toBe(true);
      const record = await fake.ctx.state.get('h2');
      expect(record).toMatchObject({
        type: 'hermes',
        group: 'team',
        internet: true,
        options: { path: repo },
      });
      const [command, env] = fake.ctx.host.run.mock.calls.at(-1) ?? [];
      expect(command).toBe(
        `HERMES_UID=$(id -u) HERMES_GID=$(id -g) docker compose --project-directory ${repo} ` +
          `-f ${join(repo, 'docker-compose.yml')} -f ${join(dir, 'workloads', 'h2', 'docker-compose.override.yml')} ` +
          '-p agm-h2 up -d gateway',
      );
      expect(env).toMatchObject({
        AGM_AGENT: 'h2',
        AGM_NETWORK: 'agm-h2',
        AGM_GROUP_NETWORK: 'agm-group-team',
      });
      // The start command made no container: an issue, and no links.
      expect(result.prepare.issues.map((i) => i.item)).toContain('workload');
      const override = await readFile(join(dir, 'workloads', 'h2', 'docker-compose.override.yml'), 'utf8');
      expect(override).toContain('container_name: h2');
      expect(override).toContain('networks: [sandbox, group]');
      expect(override).toContain('name: agm-group-team');
      expect(override).toContain(`source: ${join(repo, 'data')}`);
      expect(fake.ctx.network.ensureGroup).toHaveBeenCalledWith('team');

      // The second start needs no path; the type cannot change.
      await toolkit.startAgent({ name: 'h2' });
      await expect(toolkit.startAgent({ type: 'custom', name: 'h2' })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it('refuses a hermes agent without a repository', async () => {
    await expect(toolkit.createAgent({ type: 'hermes', name: 'h' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(toolkit.createAgent({ type: 'nope', name: 'x' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('a custom agent needs its container to start', async () => {
    await toolkit.createAgent({ name: 'c' });
    await expect(toolkit.startAgent({ name: 'c' })).rejects.toMatchObject({ code: 'WORKLOAD_MISSING' });
  });

  it('a custom agent runs its own start and stop commands; agents set changes them', async () => {
    await toolkit.createAgent({ name: 'c', commands: { start: 'up.sh', stop: '', acp: 'x acp' } });
    expect((await fake.ctx.state.get('c'))?.commands).toEqual({ start: 'up.sh', acp: 'x acp' });
    fake.setContainer({
      id: 'x',
      name: 'c',
      running: true,
      status: 'running',
      pid: 1,
      labels: {},
      mounts: [
        { source: '/srv/agent-manager/c', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
      ],
      networks: [],
    });
    const result = await toolkit.startAgent({ name: 'c' });
    expect(result.prepare.issues).toEqual([]);
    expect(fake.ctx.host.run.mock.calls.at(-1)?.[0]).toBe('up.sh');
    await toolkit.stopAgent({ name: 'c' });
    expect(fake.ctx.docker.stop).toHaveBeenCalledWith('c');
    const status = await toolkit.updateAgent({ name: 'c', commands: { stop: 'down.sh', acp: '' } });
    expect(status.commands).toEqual({ start: 'up.sh', stop: 'down.sh' });
    expect(status.ownCommands).toEqual(['start', 'stop']);
    await toolkit.stopAgent({ name: 'c' });
    expect(fake.ctx.host.run.mock.calls.at(-1)?.[0]).toBe('down.sh');
    fake.ctx.host.run.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'boom' });
    await expect(toolkit.stopAgent({ name: 'c' })).rejects.toThrow('boom');
  });

  it('the commands of a record replace the commands of the hermes type', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'sbm-hermes-'));
    try {
      await writeFile(join(repo, 'docker-compose.yml'), 'services: {}\n');
      await toolkit.createAgent({
        type: 'hermes',
        name: 'h',
        options: { path: repo },
        commands: { acp: 'hermes acp --x' },
      });
      const status = await toolkit.getAgentStatus({ name: 'h' });
      expect(status.commands.acp).toBe('hermes acp --x');
      expect(status.commands.user).toBe('hermes');
      expect(status.commands.start).toContain('up -d gateway');
      expect(status.ownCommands).toEqual(['acp']);
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});

describe('containers found by labels', () => {
  const box = (name: string, running = true): ContainerInfo => ({
    id: `${name}-id`,
    name,
    running,
    status: running ? 'running' : 'exited',
    pid: 7,
    labels: { 'hermes-agent': '1', 'hermes-task-id': name },
    mounts: [
      { source: '/srv/agent-manager/d', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
    ],
    networks: [],
  });

  it('applies mounts and links to all containers; shell needs a choice when there are many', async () => {
    await toolkit.createAgent({ name: 'd', container: 'label=hermes-agent=1,hermes-profile=default' });
    expect(await fake.ctx.state.get('d')).toMatchObject({
      container: 'label=hermes-agent=1,hermes-profile=default',
    });
    await expect(toolkit.createAgent({ name: 'e', container: 'label=nokey' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    fake.setLabeled([box('hermes-aaaa'), box('hermes-bbbb'), box('hermes-cccc', false)]);
    expect((await toolkit.getAgent({ name: 'd' })).workload).toBe('running');
    await toolkit.addMount({ agent: 'd', hostPath: hostDir, name: 'p', samePath: true });
    expect(fake.ctx.docker.containers).toHaveBeenCalledWith({
      'hermes-agent': '1',
      'hermes-profile': 'default',
    });
    expect(fake.ctx.links.link.mock.calls.map((c) => c[0])).toEqual(['hermes-aaaa', 'hermes-bbbb']);

    const error = await toolkit.openShell({ name: 'd' }).catch((e: Error) => e);
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect((error as Error).message).toContain('hermes-bbbb');
    await toolkit.openShell({ name: 'd', container: 'hermes-bbbb', command: ['id'] });
    expect(fake.ctx.docker.raw.mock.calls.at(-1)?.[0]).toEqual(['exec', '-i', 'hermes-bbbb', 'id']);
    await expect(toolkit.openShell({ name: 'd', container: 'hermes-cccc' })).rejects.toMatchObject({
      code: 'WORKLOAD_NOT_RUNNING',
    });

    const status = await toolkit.getAgentStatus({ name: 'd' });
    expect(status).toMatchObject({
      apiVersion: 2,
      containerSelector: 'label=hermes-agent=1,hermes-profile=default',
      networkOwner: 'managed',
    });
    expect(status.containers.map((c) => [c.name, c.running, c.propagation, c.stale])).toEqual([
      ['hermes-aaaa', true, 'rslave', false],
      ['hermes-bbbb', true, 'rslave', false],
      ['hermes-cccc', false, 'rslave', false],
    ]);
    // Another program owns the containers: delete --force leaves them.
    await expect(toolkit.deleteAgent({ name: 'd' })).rejects.toMatchObject({ code: 'AGENT_IN_USE' });
    await toolkit.deleteAgent({ name: 'd', force: true });
    expect(fake.ctx.docker.remove).not.toHaveBeenCalled();
  });
});

describe('external network', () => {
  it('manages only the mounts: no network, no proxy, and network commands refuse', async () => {
    await toolkit.createAgent({ name: 'x', network: 'external' });
    expect(fake.ctx.network.ensure).not.toHaveBeenCalled();
    expect(fake.ctx.proxy.apply).not.toHaveBeenCalled();
    await expect(toolkit.allowWeb({ agent: 'x', patterns: ['a.com'] })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(toolkit.setInternet({ agent: 'x', enabled: true })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect((await toolkit.getNetworkAccess({ agent: 'x' })).external).toBe(true);
    const setup = await toolkit.getWorkloadSetup({ name: 'x' });
    expect(setup.env).toEqual({});
    expect(setup.dockerRunArgs).not.toContain('--network');
    expect(setup.mountArg).toBe(
      'type=bind,source=/srv/agent-manager/x,target=/mnt/dyn,bind-propagation=rslave',
    );
    await expect(toolkit.createAgent({ name: 'y', network: 'nope' as 'managed' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });
});

describe('in-container mount root', () => {
  it('saves the path of the agent and applies it to the workload setup', async () => {
    await toolkit.createAgent({ name: 'a' });
    const result = await toolkit.setMountTarget({ agent: 'a', root: '/data/dyn' });
    expect(result).toMatchObject({
      setting: 'in-container-mount-root',
      root: '/data/dyn',
      previous: '',
      effective: '/data/dyn',
      restart: false,
      containers: [],
    });
    expect((await toolkit.getWorkloadSetup({ name: 'a' })).mountArg).toBe(
      'type=bind,source=/srv/agent-manager/a,target=/data/dyn,bind-propagation=rslave',
    );
    expect((await toolkit.getAgentStatus({ name: 'a' })).setup.mountTarget).toBe('/data/dyn');
    // The setting is saved, not only in memory.
    expect((await fake.ctx.state.get('a'))?.mountTarget).toBe('/data/dyn');
    // A mount of the agent follows the new root.
    const mount = await toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'p' });
    expect(await toolkit.listMounts({ agent: 'a' })).toEqual([mount]);
    expect((await toolkit.getWorkloadSetup({ name: 'a' })).mountTarget).toBe('/data/dyn');
  });

  it('an empty value removes the setting, so the default applies again', async () => {
    await toolkit.createAgent({ name: 'a' });
    await toolkit.setMountTarget({ agent: 'a', root: '/data/dyn' });
    expect(await toolkit.setMountTarget({ agent: 'a', root: '' })).toMatchObject({
      root: '',
      previous: '/data/dyn',
      effective: '/mnt/dyn',
    });
  });

  it('lists the running containers that mount another path', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer({
      id: 'x',
      name: 'a',
      running: true,
      status: 'running',
      pid: 99,
      labels: {},
      mounts: [
        { source: '/srv/agent-manager/a', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
      ],
      networks: [],
    });
    const changed = await toolkit.setMountTarget({ agent: 'a', root: '/data/dyn' });
    expect(changed).toMatchObject({ restart: true, containers: ['a'] });
    const same = await toolkit.setMountTarget({ agent: 'a', root: '/mnt/dyn' });
    expect(same).toMatchObject({ restart: false, containers: [] });
  });

  it('reports a container that mounts the zone at another path as stale, and keeps the files there', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer({
      id: 'x',
      name: 'a',
      running: true,
      status: 'running',
      pid: 99,
      labels: {},
      mounts: [
        { source: '/srv/agent-manager/a', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
      ],
      networks: [],
    });
    await toolkit.setMountTarget({ agent: 'a', root: '/data/dyn' });

    // The container keeps the old path: the tool says so instead of binding into the wrong place.
    await expect(toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'p' })).rejects.toMatchObject({
      code: 'WORKLOAD_STALE',
      message: expect.stringMatching(/mounts its drop zone at \/mnt\/dyn, not at \/data\/dyn/),
    });

    const status = await toolkit.getAgentStatus({ name: 'a' });
    expect(status.setup.mountTarget).toBe('/data/dyn');
    expect(status.containers).toEqual([
      expect.objectContaining({ name: 'a', mountTarget: '/mnt/dyn', propagation: 'rslave' }),
    ]);
  });

  it('the hermes-desktop agent resets to the default of its type', async () => {
    await toolkit.createAgent({ type: 'hermes-desktop', name: 'hd' });
    expect((await toolkit.getWorkloadSetup({ name: 'hd' })).mountTarget).toBe('/workspace/dyn');
    await toolkit.setMountTarget({ agent: 'hd', root: '/data/dyn' });
    const reset = await toolkit.setMountTarget({ agent: 'hd', root: '' });
    expect(reset).toMatchObject({ root: '', previous: '/data/dyn', effective: '/workspace/dyn' });
    expect((await toolkit.getWorkloadSetup({ name: 'hd' })).mountArg).toBe(
      'type=bind,source=/srv/agent-manager/hd,target=/workspace/dyn,bind-propagation=rslave',
    );
  });

  it('refuses a relative path and the directories of the workload', async () => {
    await toolkit.createAgent({ name: 'a' });
    for (const root of ['data/dyn', '/data/../dyn', '/', '/root', '/etc', '/workspace', '/workspace/.']) {
      await expect(toolkit.setMountTarget({ agent: 'a', root })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
    }
    await expect(toolkit.setMountTarget({ agent: 'nope', root: '/data/dyn' })).rejects.toMatchObject({
      code: 'AGENT_NOT_FOUND',
    });
  });
});

describe('hermes-desktop', () => {
  it('finds the sandboxes of a profile, has an external network, and configures Hermes on request', async () => {
    const config = join(hostDir, 'config.yaml');
    await writeFile(config, '# mine\nterminal:\n  backend: docker\n');
    const result = await toolkit.createAgent({
      type: 'hermes-desktop',
      name: 'hd',
      options: { profile: 'work', config },
      configure: true,
    });
    expect(await fake.ctx.state.get('hd')).toMatchObject({ network: 'external', container: '' });
    expect(result.notes?.[0]).toContain(
      'added --mount=type=bind,source=/srv/agent-manager/hd,target=/workspace/dyn',
    );
    const text = await readFile(config, 'utf8');
    expect(text).toContain('# mine');
    expect(text).toContain(
      '- --mount=type=bind,source=/srv/agent-manager/hd,target=/workspace/dyn,bind-propagation=rslave',
    );
    expect(await readFile(`${config}.agent-manager.bak`, 'utf8')).toContain('backend: docker');
    // A second run changes nothing; the labels of the profile find the containers.
    const again = await toolkit.prepareAgent({ name: 'hd', configure: true });
    expect(again.notes?.[0]).toContain('has the drop zone mount already');
    expect(fake.ctx.docker.containers).toHaveBeenCalledWith({
      'hermes-agent': '1',
      'hermes-profile': 'work',
    });
    // Hermes starts and stops its containers.
    expect((await toolkit.startAgent({ name: 'hd' })).exitCode).toBe(0);
    await toolkit.stopAgent({ name: 'hd' });
    expect(fake.ctx.docker.stop).not.toHaveBeenCalled();
    await expect(toolkit.prepareAgent({ name: 'c2', configure: true })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('replaces the old mount flag after a change of the in-container mount root', async () => {
    const config = join(hostDir, 'config.yaml');
    await writeFile(config, '# mine\nterminal:\n  backend: docker\n');
    await toolkit.createAgent({ type: 'hermes-desktop', name: 'h2', options: { config }, configure: true });
    await toolkit.setMountTarget({ agent: 'h2', root: '/data/dyn' });
    await toolkit.prepareAgent({ name: 'h2', configure: true });
    const text = await readFile(config, 'utf8');
    expect(text).toContain('target=/data/dyn');
    expect(text).not.toContain('target=/workspace/dyn');
    expect(text.match(/--mount=type=bind/g)).toHaveLength(1);
  });
});

describe('watch', () => {
  const box = (name: string): ContainerInfo => ({
    id: `${name}-id`,
    name,
    running: true,
    status: 'running',
    pid: 9,
    labels: { 'hermes-agent': '1', 'hermes-profile': 'default' },
    mounts: [
      {
        source: '/srv/agent-manager/w',
        destination: '/workspace/dyn',
        propagation: 'rslave',
        readWrite: true,
      },
    ],
    networks: [],
  });

  it('matches containers by name or by labels', () => {
    const own = newRecord('a');
    expect(matchesAgent(own, { name: 'a' })).toBe(true);
    expect(matchesAgent(own, { name: 'b' })).toBe(false);
    const ext = { ...newRecord('w'), type: 'hermes-desktop', options: { profile: 'default' } };
    expect(matchesAgent(ext, { name: 'hermes-1', 'hermes-agent': '1', 'hermes-profile': 'default' })).toBe(
      true,
    );
    expect(matchesAgent(ext, { name: 'hermes-2', 'hermes-agent': '1', 'hermes-profile': 'work' })).toBe(
      false,
    );
  });

  it('restores all agents, then removes the stale containers of another program (with --remove-stale)', async () => {
    await toolkit.createAgent({ type: 'hermes-desktop', name: 'w' });
    fake.setLabeled([box('hermes-old')]);
    fake.ctx.zone.workloadSees.mockResolvedValue(false);
    const lines: string[] = [];
    const { restoreAll } = await import('../../src/index.js');
    await restoreAll(fake.ctx as unknown as Context, { log: (l) => lines.push(l) });
    expect(fake.ctx.docker.remove).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain('hermes-old started before the drop zone');
    await restoreAll(fake.ctx as unknown as Context, { removeStale: true, log: (l) => lines.push(l) });
    expect(fake.ctx.docker.remove).toHaveBeenCalledWith('hermes-old');
    expect(lines.at(-1)).toBe('w: ready (0 mounts)');
  });
});

describe('records', () => {
  it('a saved file of an older version loads with the defaults of the new fields', async () => {
    const { writeFile: write, mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'agents'), { recursive: true });
    await write(
      join(dir, 'agents', 'old.json'),
      JSON.stringify({
        version: 1,
        name: 'old',
        createdAt: 'x',
        mounts: [],
        ports: [],
        web: [],
        networks: [],
      }),
    );
    const record = await fake.ctx.state.get('old');
    expect(record).toMatchObject({ type: 'custom', group: '', internet: false, options: {}, commands: {} });
    expect(loadRecord({ name: 'n' }).commands).not.toBe(loadRecord({ name: 'm' }).commands);
  });

  it('refuses an option that the type does not have', async () => {
    await expect(toolkit.createAgent({ name: 'c', options: { path: '/x' } })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });
});

describe('older records', () => {
  it('a record with no type takes the type of its first typed start', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'sbm-hermes-'));
    try {
      await writeFile(join(repo, 'docker-compose.yml'), 'services: {}\n');
      const old = newRecord('hermes');
      await fake.ctx.state.put(old);
      await toolkit.startAgent({
        name: 'hermes',
        type: 'hermes',
        options: { path: repo, data: join(repo, 'data') },
      });
      expect((await fake.ctx.state.get('hermes'))?.type).toBe('hermes');
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});

describe('start and status', () => {
  it('start needs a type for a new agent, and create --start needs a new name', async () => {
    await expect(toolkit.startAgent({ name: 'nobody' })).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' });
    await toolkit.createAgent({ name: 'c' });
    await expect(toolkit.startAgent({ name: 'c', type: 'custom', requireNew: true })).rejects.toMatchObject({
      code: 'AGENT_EXISTS',
    });
  });

  it('status gives the agent, mounts, network access and setup', async () => {
    await toolkit.createAgent({ name: 'a', group: 'team' });
    const status = await toolkit.getAgentStatus({ name: 'a' });
    expect(status.agent).toMatchObject({ name: 'a', type: 'custom', group: 'team' });
    expect(status.mounts).toEqual([]);
    expect(status.network.internet).toBe(false);
    expect(status.setup.groupNetwork).toBe('agm-group-team');
  });
});

describe('shell', () => {
  const container = (running: boolean) => ({
    id: 'x',
    name: 'a',
    running,
    status: running ? 'running' : 'exited',
    pid: 1,
    labels: {},
    mounts: [],
    networks: [],
  });

  it('refuses a missing or stopped workload', async () => {
    await toolkit.createAgent({ name: 'a' });
    await expect(toolkit.openShell({ name: 'a' })).rejects.toMatchObject({ code: 'WORKLOAD_MISSING' });
    fake.setContainer(container(false));
    await expect(toolkit.openShell({ name: 'a' })).rejects.toMatchObject({ code: 'WORKLOAD_NOT_RUNNING' });
  });

  it('runs bash (or sh) in the workload, connected to the terminal', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer(container(true));
    fake.ctx.docker.raw.mockResolvedValueOnce({ code: 3, stdout: '', stderr: '' });
    expect(await toolkit.openShell({ name: 'a', tty: true })).toEqual({ exitCode: 3 });
    const [args, opts] = fake.ctx.docker.raw.mock.calls.at(-1) ?? [];
    expect(args?.slice(0, 4)).toEqual(['exec', '-i', '-t', 'a']);
    expect(args?.at(-1)).toContain('exec bash');
    expect(opts).toEqual({ inheritStdio: true });
    await toolkit.openShell({ name: 'a', command: ['ls', '/mnt/dyn'] });
    expect(fake.ctx.docker.raw.mock.calls.at(-1)?.[0]).toEqual(['exec', '-i', 'a', 'ls', '/mnt/dyn']);
    await toolkit.openShell({ name: 'a', user: 'root', command: ['id'] });
    expect(fake.ctx.docker.raw.mock.calls.at(-1)?.[0]).toEqual(['exec', '-i', '-u', 'root', 'a', 'id']);
  });
});

describe('same-path mounts and ACP', () => {
  const running = {
    id: 'x',
    name: 'a',
    running: true,
    status: 'running',
    pid: 99,
    labels: {},
    mounts: [
      { source: '/srv/agent-manager/a', destination: '/mnt/dyn', propagation: 'rslave', readWrite: true },
    ],
    networks: [],
  };

  it('links a same-path mount in a running workload; a failed link detaches the mount', async () => {
    await toolkit.createAgent({ name: 'a' });
    fake.setContainer(running);
    const mount = await toolkit.addMount({
      agent: 'a',
      hostPath: hostDir,
      name: 'p',
      readOnly: false,
      samePath: true,
    });
    expect(mount.samePath).toBe(true);
    expect(fake.ctx.links.link).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ name: 'p', samePath: true }),
      '/mnt/dyn',
    );

    fake.ctx.links.link.mockRejectedValueOnce(new Error('path taken'));
    await expect(
      toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'q', samePath: true }),
    ).rejects.toThrow('path taken');
    expect(fake.ctx.zone.unbind).toHaveBeenCalledWith('a', 'q', true);
    expect((await fake.ctx.state.get('a'))?.mounts.map((m) => m.name)).toEqual(['p']);

    await toolkit.removeMount({ agent: 'a', name: 'p' });
    expect(fake.ctx.links.unlink).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ name: 'p' }),
      '/mnt/dyn',
    );
  });

  it('makes the links again after a start', async () => {
    await toolkit.createAgent({ name: 'a' });
    await toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'p', samePath: true });
    expect(fake.ctx.links.link).not.toHaveBeenCalled();
    fake.setContainer({ ...running, running: false });
    fake.ctx.links.link.mockRejectedValueOnce(new Error('no ln'));
    const result = await toolkit.startAgent({ name: 'a' });
    expect(fake.ctx.links.link).toHaveBeenCalledTimes(1);
    expect(result.prepare.issues.map((i) => [i.kind, i.item])).toEqual([['mount', 'p']]);
  });

  it('acp --auto-mount attaches the host directory of a session and makes a temporary one', async () => {
    await toolkit.createAgent({ name: 'a', commands: { acp: 'x acp', user: 'app' } });
    fake.setContainer(running);
    // A project outside the temporary directories (they get an empty directory instead).
    const project = await mkdtemp(join(process.cwd(), '.agm-test-'));
    const sent: string[] = [];
    fake.ctx.docker.raw.mockImplementationOnce(async (_args: string[], opts?: unknown) => {
      const transform = (opts as { transformInput: (l: string) => Promise<string> }).transformInput;
      for (const cwd of [project, '/tmp/probe', project]) {
        sent.push(
          await transform(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session/new', params: { cwd } })),
        );
      }
      sent.push(await transform('not json'));
      return { code: 0, stdout: '', stderr: '' };
    });
    const ok = vi.fn(async (_args: string[]) => '');
    (fake.ctx.docker as unknown as { ok: typeof ok }).ok = ok;
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await toolkit.runAcp({ name: 'a', autoMount: true })).toEqual({ exitCode: 0 });
    } finally {
      stderr.mockRestore();
      await rm(project, { recursive: true, force: true });
    }
    expect(sent.at(-1)).toBe('not json');
    const record = await fake.ctx.state.get('a');
    expect(record?.mounts).toHaveLength(1);
    expect(record?.mounts[0]).toMatchObject({ readOnly: false, samePath: true });
    expect(ok).toHaveBeenCalledTimes(1);
    expect(ok.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining(['exec', '-u', '0', 'a', '/tmp/probe', 'app']),
    );
  });

  it('runs the ACP program of the type as its user, and refuses other cases', async () => {
    await toolkit.createAgent({ name: 'a' });
    await expect(toolkit.runAcp({ name: 'a' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const record = await fake.ctx.state.get('a');
    if (record) await fake.ctx.state.put({ ...record, type: 'hermes', options: { path: '/x', data: '/y' } });
    await expect(toolkit.runAcp({ name: 'a' })).rejects.toMatchObject({ code: 'WORKLOAD_MISSING' });
    fake.setContainer({ ...running, running: false });
    await expect(toolkit.runAcp({ name: 'a' })).rejects.toMatchObject({ code: 'WORKLOAD_NOT_RUNNING' });
    fake.setContainer(running);
    await toolkit.runAcp({ name: 'a', args: ['--verbose'] });
    expect(fake.ctx.docker.raw.mock.calls.at(-1)).toEqual([
      ['exec', '-i', '-u', 'hermes', 'a', 'sh', '-c', 'exec hermes acp "$@"', 'sh', '--verbose'],
      { inheritStdio: true },
    ]);
  });
});
