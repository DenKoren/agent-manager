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
  loadConfig,
  newRecord,
  StateStore,
  type Toolkit,
} from '../../src/index.js';
import { checkNames, defaultAlias } from '../../src/operations/allow-port.js';
import { forwarderSpecs, proxyWanted } from '../../src/operations/shared.js';

/** A context with in-memory components. It checks the operation logic without Docker. */
function fakeContext(stateDir: string) {
  const mounts = new Map<string, ActiveMount[]>();
  const forwarders = new Map<string, ForwarderStatus[]>();
  let container: ContainerInfo | null = null;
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
    docker: {
      container: vi.fn(async () => container),
      network: vi.fn(async (name: string) => ({ name, internal: true, subnets: [], labels: {} })),
      connect: vi.fn(async () => {}),
      disconnect: vi.fn(async () => {}),
      raw: vi.fn(async (_args: string[], _opts?: unknown) => ({ code: 0, stdout: '', stderr: '' })),
      start: vi.fn(async () => {}),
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
    expect(fake.ctx.zone.bind).toHaveBeenCalledWith('a', expect.objectContaining({ name: 'm' }), 99);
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
      'type=bind,src=/srv/agent-manager/a,dst=/mnt/dyn,bind-propagation=rslave',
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
    expect(guide.sections.map((s) => s.heading)).toContain('1. Start hermes');
    await expect(toolkit.getGuide({ topic: 'nope' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect((await toolkit.listGuides()).map((g) => g.topic)).toEqual(['hermes']);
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
      const [args, opts] = fake.ctx.docker.raw.mock.calls.at(-1) ?? [];
      expect(args).toEqual([
        'compose',
        '--project-directory',
        repo,
        '-f',
        join(repo, 'docker-compose.yml'),
        '-f',
        join(dir, 'workloads', 'h2', 'docker-compose.override.yml'),
        '-p',
        'agm-h2',
        'up',
        '-d',
        'gateway',
      ]);
      expect((opts as { env: Record<string, string> }).env.HERMES_UID).toMatch(/^[0-9]+$/);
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
    );

    fake.ctx.links.link.mockRejectedValueOnce(new Error('path taken'));
    await expect(
      toolkit.addMount({ agent: 'a', hostPath: hostDir, name: 'q', samePath: true }),
    ).rejects.toThrow('path taken');
    expect(fake.ctx.zone.unbind).toHaveBeenCalledWith('a', 'q', true);
    expect((await fake.ctx.state.get('a'))?.mounts.map((m) => m.name)).toEqual(['p']);

    await toolkit.removeMount({ agent: 'a', name: 'p' });
    expect(fake.ctx.links.unlink).toHaveBeenCalledWith('a', expect.objectContaining({ name: 'p' }));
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
      ['exec', '-i', '-u', 'hermes', 'a', '/opt/hermes/.venv/bin/hermes-acp', '--verbose'],
      { inheritStdio: true },
    ]);
  });
});
