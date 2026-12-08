import { SandboxError } from '@agent-manager/contract';
import type { Toolkit } from '@agent-manager/core';
import { describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/app.js';
import { bufferOutput } from '../src/output.js';

const settings = {
  mountTarget: '/mnt/dyn',
  proxyUrl: 'http://agm-proxy:8888',
  vmRoot: '/srv/x',
  stateDir: '/s',
};
const setup = {
  agent: 'hermes',
  containerName: 'hermes',
  network: 'agm-hermes',
  dropZone: '/srv/agent-manager/hermes',
  mountTarget: '/mnt/dyn',
  env: {
    HTTP_PROXY: 'http://agm-proxy:8888',
    HTTPS_PROXY: 'http://agm-proxy:8888',
    NO_PROXY: 'localhost,127.0.0.1',
  },
  dockerRunArgs: ['--name', 'hermes', '--network', 'agm-hermes', '-e', 'NO_PROXY=localhost,127.0.0.1'],
};
const agentInfo = {
  name: 'hermes',
  type: 'custom',
  options: {} as Record<string, string>,
  createdAt: '2026-01-01T00:00:00.000Z',
  workload: 'running' as const,
  mounts: 1,
  ports: 2,
  web: 0,
  networks: 0,
};

/** A toolkit whose methods are mocks. Each test sets the methods that it needs. */
function fakeToolkit(overrides: Partial<Record<keyof Toolkit, unknown>> = {}): Toolkit {
  const base: Record<string, unknown> = {
    getSettings: vi.fn(async () => settings),
    getWorkloadSetup: vi.fn(async () => setup),
  };
  return new Proxy({ ...base, ...overrides } as Record<string, unknown>, {
    get(target, key: string) {
      if (!(key in target))
        target[key] = vi.fn(async () => {
          throw new Error(`unexpected call: ${key}`);
        });
      return target[key];
    },
  }) as unknown as Toolkit;
}

async function cli(argv: string[], toolkit: Toolkit = fakeToolkit()) {
  const output = bufferOutput();
  const code = await runCli(argv, { output, toolkit: () => toolkit });
  return { code, out: output.out, err: output.err };
}

describe('CLI', () => {
  it('prints agents as a table, and as JSON with --json', async () => {
    const toolkit = fakeToolkit({ listAgents: vi.fn(async () => [agentInfo]) });
    const table = await cli(['agents', 'list'], toolkit);
    expect(table.code).toBe(0);
    expect(table.out).toMatch(/NAME\s+TYPE\s+GROUP\s+WORKLOAD\s+MOUNTS/);
    expect(table.out).toMatch(/hermes\s+custom\s+-\s+running\s+1\s+2/);

    const json = await cli(['--json', 'agents', 'ls'], toolkit);
    expect(JSON.parse(json.out)).toEqual([agentInfo]);
  });

  it('maps "add" arguments and options to addMount', async () => {
    const addMount = vi.fn(async () => ({
      agent: 'hermes',
      name: 'refs',
      hostPath: '/h/docs',
      readOnly: true,
      active: true,
    }));
    const r = await cli(['mount', 'add', '--ro', 'hermes', '/h/docs', 'refs'], fakeToolkit({ addMount }));
    expect(addMount).toHaveBeenCalledWith({
      agent: 'hermes',
      hostPath: '/h/docs',
      name: 'refs',
      readOnly: true,
    });
    expect(r.out).toBe('/h/docs -> hermes:/mnt/dyn/refs (ro)\n');
  });

  it('parses the target and repeatable networks of "net allow"', async () => {
    const allowPort = vi.fn(async () => ({
      alias: 'pg',
      port: 5433,
      target: { host: 'postgres', port: 5432 },
      networks: ['a', 'b'],
    }));
    const r = await cli(
      ['net', 'allow', '-n', 'a', '--network', 'b', '--as', 'pg', '-p', '5433', 'hermes', 'postgres:5432'],
      fakeToolkit({ allowPort }),
    );
    expect(r.code).toBe(0);
    expect(allowPort).toHaveBeenCalledWith({
      agent: 'hermes',
      target: { host: 'postgres', port: 5432 },
      alias: 'pg',
      port: 5433,
      networks: ['a', 'b'],
    });
  });

  it('gives all arguments after the agent of "run" to docker without parsing', async () => {
    const runAgent = vi.fn(async () => ({
      prepare: { agent: agentInfo, created: false, issues: [] },
      exitCode: 0,
      output: 'abc123',
    }));
    const r = await cli(
      ['run', 'hermes', '-d', '--rm', '-h', 'box', 'img', 'sleep', '1'],
      fakeToolkit({ runAgent }),
    );
    expect(runAgent).toHaveBeenCalledWith({
      name: 'hermes',
      dockerArgs: ['-d', '--rm', '-h', 'box', 'img', 'sleep', '1'],
      interactive: false,
    });
    expect(r.out).toBe('abc123\n');
  });

  it('prints restore issues and exits 1 when prepare cannot restore all items', async () => {
    const prepareAgent = vi.fn(async () => ({
      agent: agentInfo,
      created: false,
      issues: [{ kind: 'mount', item: 'docs', message: '/x is not a directory on the host' }],
    }));
    const r = await cli(['agent', 'prepare', 'hermes'], fakeToolkit({ prepareAgent }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('Prepared agent hermes');
    expect(r.out).toContain("warning: mount 'docs': /x is not a directory on the host");
  });

  it('prints sandbox errors and maps INVALID_ARGUMENT to exit code 2', async () => {
    const createAgent = vi.fn(async () => {
      throw new SandboxError('AGENT_EXISTS', "agent 'hermes' exists");
    });
    const exists = await cli(['agents', 'create', 'hermes'], fakeToolkit({ createAgent }));
    expect(exists).toMatchObject({ code: 1, err: "error: agent 'hermes' exists\n" });

    const bad = await cli(['net', 'allow', 'hermes', 'no-port']);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain('incorrect target');

    const json = await cli(['--json', 'agents', 'create', 'hermes'], fakeToolkit({ createAgent }));
    expect(JSON.parse(json.err)).toEqual({
      error: { code: 'AGENT_EXISTS', message: "agent 'hermes' exists" },
    });
  });

  it('shows help without the toolkit, and exits 2 for usage errors', async () => {
    const make = vi.fn(() => fakeToolkit());
    const output = bufferOutput();
    expect(await runCli(['net', 'allow', '--help'], { output, toolkit: make })).toBe(0);
    expect(output.out).toContain('Usage: agent-manager net allow [options] <AGENT> <TARGET>');
    expect(output.out).toContain('Examples:');
    expect(make).not.toHaveBeenCalled();

    expect((await cli(['nope'])).code).toBe(2);
    expect((await cli(['mount', 'add', 'hermes'])).code).toBe(2);
    expect((await cli(['mount', 'add', 'hermes', '/h/docs'])).code).toBe(2);
    const both = await cli(['mount', 'add', '--ro', '--rw', 'hermes', '/h/docs']);
    expect(both.code).toBe(2);
    expect(both.err).toContain('give the mode');
  });

  it('answers "__complete" from the toolkit', async () => {
    const listAgents = vi.fn(async () => [agentInfo]);
    const r = await cli(['__complete', '--', 'status', ''], fakeToolkit({ listAgents }));
    expect(r.out).toBe('hermes\n:none\n');
  });

  it('prints completion scripts', async () => {
    expect((await cli(['completion', 'fish'])).out).toContain(
      "complete -c agent-manager -f -a '(__agent_manager_complete)'",
    );
    expect((await cli(['completion', 'bash'])).out).toContain(
      'complete -F _agent_manager_complete agent-manager',
    );
  });
});

describe('workload setup output', () => {
  it('create prints the container name, network, drop zone and proxy, and how to start the workload', async () => {
    const createAgent = vi.fn(async () => ({
      agent: { ...agentInfo, workload: 'missing' },
      created: true,
      issues: [],
    }));
    const r = await cli(['agents', 'create', 'hermes'], fakeToolkit({ createAgent }));
    expect(r.out).toContain('Created agent hermes.');
    expect(r.out).toMatch(/container name:\s+hermes/);
    expect(r.out).toMatch(/network:\s+agm-hermes/);
    expect(r.out).toContain('/srv/agent-manager/hermes -> /mnt/dyn');
    expect(r.out).toContain('agent-manager run hermes -d IMAGE');

    const json = JSON.parse(
      (await cli(['--json', 'agents', 'create', 'hermes'], fakeToolkit({ createAgent }))).out,
    );
    expect(json.setup.network).toBe('agm-hermes');
  });

  it('show prints docker run flags and a compose fragment', async () => {
    const getAgent = vi.fn(async () => agentInfo);
    const r = await cli(['agents', 'show', 'hermes'], fakeToolkit({ getAgent }));
    expect(r.out).toContain(
      'docker run -d \\\n  --name hermes \\\n  --network agm-hermes \\\n  -e NO_PROXY=localhost,127.0.0.1 \\\n  IMAGE',
    );
    expect(r.out).toContain('    name: agm-hermes\n    external: true');
    expect(r.out).toContain('        source: /srv/agent-manager/hermes');
  });
});

describe('review fixes', () => {
  it('accepts --json after the subcommand, but not inside docker arguments of "run"', async () => {
    const listAgents = vi.fn(async () => [agentInfo]);
    const r = await cli(['agents', 'list', '--json'], fakeToolkit({ listAgents }));
    expect(JSON.parse(r.out)).toEqual([agentInfo]);

    const runAgent = vi.fn(async () => ({
      prepare: { agent: agentInfo, created: false, issues: [] },
      exitCode: 0,
      output: 'id',
    }));
    await cli(['run', 'hermes', '-d', 'img', 'tool', '--json'], fakeToolkit({ runAgent }));
    expect(runAgent).toHaveBeenCalledWith({
      name: 'hermes',
      dockerArgs: ['-d', 'img', 'tool', '--json'],
      interactive: false,
    });
  });

  it('agents delete --force passes force', async () => {
    const deleteAgent = vi.fn(async () => {});
    await cli(['agents', 'delete', '--force', 'hermes'], fakeToolkit({ deleteAgent }));
    expect(deleteAgent).toHaveBeenCalledWith({ name: 'hermes', force: true });
  });

  it('start reports what it restored', async () => {
    const startAgent = vi.fn(async () => ({
      prepare: { agent: agentInfo, created: false, issues: [] },
      created: false,
      exitCode: 0,
      output: '',
    }));
    const r = await cli(['start', 'hermes'], fakeToolkit({ startAgent }));
    expect(startAgent).toHaveBeenCalledWith({ name: 'hermes', interactive: true });
    expect(r.out).toContain('Started hermes: 1 mount, 2 ports, 0 web patterns, 0 networks.\n');
  });

  it('net ls shows whether the web proxy runs', async () => {
    const access = {
      agent: 'hermes',
      ports: [],
      web: ['example.com'],
      webActive: false,
      internet: false,
      networks: [],
    };
    const r = await cli(
      ['net', 'ls', 'hermes'],
      fakeToolkit({ getNetworkAccess: vi.fn(async () => access) }),
    );
    expect(r.out).toContain('not running: run prepare');
  });
});

describe('internet mode', () => {
  it('net internet on/off calls setInternet and shows the mode', async () => {
    const access = { agent: 'hermes', ports: [], web: [], webActive: true, internet: true, networks: [] };
    const setInternet = vi.fn(async () => access);
    const r = await cli(['net', 'internet', 'hermes', 'on'], fakeToolkit({ setInternet }));
    expect(setInternet).toHaveBeenCalledWith({ agent: 'hermes', enabled: true });
    expect(r.out).toContain('Internet for hermes: on');

    const bad = await cli(['net', 'internet', 'hermes', 'maybe'], fakeToolkit({ setInternet }));
    expect(bad.code).toBe(2);

    const ls = await cli(
      ['net', 'ls', 'hermes'],
      fakeToolkit({ getNetworkAccess: vi.fn(async () => access) }),
    );
    expect(ls.out).toContain('internet mode: on');
  });
});

describe('agents show --compose', () => {
  it('prints only a compose file with the image', async () => {
    const r = await cli(['agents', 'show', 'hermes', '--compose', '--image', 'my/img:1']);
    expect(r.out.startsWith('services:\n  hermes:\n    image: my/img:1\n')).toBe(true);
    expect(r.out).not.toContain('Agent:');
  });
});

describe('guide', () => {
  it('lists guides, prints a guide, and prints only the override file', async () => {
    const listGuides = vi.fn(async () => [{ topic: 'hermes', summary: 'Run hermes' }]);
    const guide = {
      topic: 'hermes',
      title: 'Run hermes',
      sections: [{ heading: '1. Make the agent', body: 'Text\n$ agent-manager agents create hermes' }],
      files: { 'docker-compose.override.yml': 'services:\n  gateway: {}\n' },
    };
    const getGuide = vi.fn(async () => guide);
    expect((await cli(['guide'], fakeToolkit({ listGuides }))).out).toMatch(/hermes\s+Run hermes/);
    const full = await cli(['guide', 'hermes', '--agent', 'h2'], fakeToolkit({ getGuide }));
    expect(getGuide).toHaveBeenCalledWith({ topic: 'hermes', agent: 'h2' });
    expect(full.out).toContain('1. Make the agent\n  Text\n  $ agent-manager agents create hermes');
    expect(full.out).toContain('File: docker-compose.override.yml');
    expect((await cli(['guide', 'hermes', '--override'], fakeToolkit({ getGuide }))).out).toBe(
      'services:\n  gateway: {}\n',
    );
  });
});

describe('agent types', () => {
  const started = (name = 'hermes', exitCode = 0) => ({
    prepare: { agent: { ...agentInfo, name }, created: true, issues: [] },
    created: true,
    exitCode,
    output: exitCode ? 'compose: no such file' : '',
  });

  it('agents create TYPE makes the agent with the type as default name, without a start', async () => {
    const createAgent = vi.fn(async () => ({
      agent: { ...agentInfo, workload: 'missing' },
      created: true,
      issues: [],
    }));
    await cli(
      ['agents', 'create', 'hermes', '--path', '/src/hermes', '--group', 'team'],
      fakeToolkit({ createAgent }),
    );
    expect(createAgent).toHaveBeenCalledWith({
      type: 'hermes',
      name: 'hermes',
      group: 'team',
      options: { path: '/src/hermes' },
    });
  });

  it('agent create TYPE --start makes and starts a new agent', async () => {
    const startAgent = vi.fn(async () => started('h2'));
    const r = await cli(
      ['agent', 'create', 'hermes', '--name', 'h2', '-p', '/src/hermes', '--start'],
      fakeToolkit({ startAgent }),
    );
    expect(startAgent).toHaveBeenCalledWith({
      type: 'hermes',
      name: 'h2',
      options: { path: '/src/hermes' },
      requireNew: true,
      interactive: true,
    });
    expect(r.out).toContain('Created and started h2');
  });

  it('start NAME --type makes a new agent; a failed start exits 1', async () => {
    const startAgent = vi.fn(async () => started('h3', 1));
    const r = await cli(['start', 'h3', '--type', 'hermes', '--group', 'g'], fakeToolkit({ startAgent }));
    expect(startAgent).toHaveBeenCalledWith({
      name: 'h3',
      type: 'hermes',
      group: 'g',
      interactive: true,
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('did not start (exit code 1)');
  });

  it('stop NAME calls stopAgent', async () => {
    const stopAgent = vi.fn(async () => {});
    await cli(['stop', 'hermes'], fakeToolkit({ stopAgent }));
    expect(stopAgent).toHaveBeenCalledWith({ name: 'hermes' });
  });

  it('status NAME prints the agent, mounts, network access and setup', async () => {
    const getAgentStatus = vi.fn(async () => ({
      agent: { ...agentInfo, type: 'hermes', group: 'team', options: { path: '/src/hermes' } },
      mounts: [{ agent: 'hermes', name: 'proj', hostPath: '/h/proj', readOnly: false, active: true }],
      network: { agent: 'hermes', ports: [], web: [], webActive: true, internet: true, networks: [] },
      setup,
      commands: { start: 'docker compose up -d gateway', acp: 'my-acp', user: 'hermes' },
      ownCommands: ['acp'],
      apiVersion: 1,
      containerSelector: 'hermes',
      containers: [
        { name: 'hermes', id: 'abcdef1234567890', running: true, propagation: 'rslave', stale: false },
      ],
      networkOwner: 'managed' as const,
    }));
    const r = await cli(['status', 'hermes'], fakeToolkit({ getAgentStatus }));
    expect(r.out).toMatch(/start:\s+docker compose up -d gateway\s+\(type\)/);
    expect(r.out).toMatch(/acp:\s+my-acp\n/);
    expect(r.out).toMatch(/stop:\s+\(docker stop\)/);
    expect(r.out).toMatch(/hermes\s+abcdef123456\s+running\s+rslave/);
    expect(r.out).toMatch(/Type:\s+hermes\s+group: team/);
    expect(r.out).toMatch(/path:\s+\/src\/hermes/);
    expect(r.out).toMatch(/proj\s+rw\s+attached\s+\/h\/proj/);
    expect(r.out).toContain('internet mode: on');
    expect(r.out).toMatch(/network:\s+agm-hermes/);
  });
});

describe('agent commands', () => {
  it('create, start and agents set pass the commands; "" removes a saved command', async () => {
    const createAgent = vi.fn(async () => ({ agent: agentInfo, created: true, issues: [] }));
    const getWorkloadSetup = vi.fn(async () => setup);
    await cli(
      [
        'agent',
        'create',
        'custom',
        '--name',
        'box',
        '--start-command',
        'run.sh',
        '--acp-command',
        'a acp',
        '--user',
        'app',
      ],
      fakeToolkit({ createAgent, getWorkloadSetup }),
    );
    expect(createAgent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'box', commands: { start: 'run.sh', acp: 'a acp', user: 'app' } }),
    );
    const updateAgent = vi.fn(async () => ({
      agent: agentInfo,
      mounts: [],
      network: { agent: 'box', ports: [], web: [], webActive: false, internet: false, networks: [] },
      setup,
      commands: {},
      ownCommands: [],
      apiVersion: 1,
      containerSelector: 'box',
      containers: [],
      networkOwner: 'managed' as const,
    }));
    const r = await cli(['agents', 'set', 'box', '--stop-command', ''], fakeToolkit({ updateAgent }));
    expect(r.code).toBe(0);
    expect(updateAgent).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'box', commands: { stop: '' } }),
    );
  });
});

describe('configure in-container-mount-root', () => {
  it('maps the arguments and prints the new path', async () => {
    const setMountTarget = vi.fn(async (input: { agent: string; root: string }) => ({
      agent: input.agent,
      setting: 'in-container-mount-root' as const,
      root: input.root,
      previous: '',
      effective: input.root,
      restart: false,
      containers: [],
      configurable: false,
    }));
    const r = await cli(
      ['configure', 'in-container-mount-root', 'hermes-desktop', '/workspace/dyn'],
      fakeToolkit({ setMountTarget }),
    );
    expect(r.code).toBe(0);
    expect(setMountTarget).toHaveBeenCalledWith({ agent: 'hermes-desktop', root: '/workspace/dyn' });
    expect(r.out).toBe(
      'hermes-desktop: the drop zone is at /workspace/dyn in the workload\n' +
        'saved: /workspace/dyn (was: the default)\n',
    );
  });

  it('names the containers to restart and the configure step of the type', async () => {
    const setMountTarget = vi.fn(async () => ({
      agent: 'hd',
      setting: 'in-container-mount-root' as const,
      root: '/data/dyn',
      previous: '/workspace/dyn',
      effective: '/data/dyn',
      restart: true,
      containers: ['hermes-aaaa'],
      configurable: true,
    }));
    const r = await cli(
      ['configure', 'in-container-mount-root', 'hd', '/data/dyn'],
      fakeToolkit({ setMountTarget }),
    );
    expect(r.out).toContain('saved: /data/dyn (was: /workspace/dyn)');
    expect(r.out).toContain('these containers keep the path they were made with: hermes-aaaa');
    expect(r.out).toContain('agent-manager agent prepare hd --configure');
  });

  it('an empty value removes the saved path, and --json prints the result', async () => {
    const setMountTarget = vi.fn(async () => ({
      agent: 'hd',
      setting: 'in-container-mount-root' as const,
      root: '',
      previous: '/data/dyn',
      effective: '/workspace/dyn',
      restart: false,
      containers: [],
      configurable: true,
    }));
    const r = await cli(['configure', 'in-container-mount-root', 'hd', ''], fakeToolkit({ setMountTarget }));
    expect(r.out).toContain('the drop zone is at /workspace/dyn in the workload');
    expect(r.out).toContain('saved path removed');
    const json = await cli(
      ['--json', 'configure', 'in-container-mount-root', 'hd', ''],
      fakeToolkit({ setMountTarget }),
    );
    expect(JSON.parse(json.out)).toMatchObject({
      root: '',
      previous: '/data/dyn',
      effective: '/workspace/dyn',
      restart: false,
      containers: [],
    });
  });
});

describe('mounts ls', () => {
  it('shows the path of the agent, not the default path of the tool', async () => {
    const listMounts = vi.fn(async () => [
      { agent: 'hermes', name: 'proj', hostPath: '/h/p', readOnly: false, active: true },
    ]);
    const getWorkloadSetup = vi.fn(async () => ({ ...setup, mountTarget: '/data/dyn' }));
    const r = await cli(['mounts', 'ls', 'hermes'], fakeToolkit({ listMounts, getWorkloadSetup }));
    expect(r.out).toContain('/data/dyn/proj');
  });
});

describe('shell', () => {
  it('opens a shell and returns its exit code; arguments after the agent are the command', async () => {
    const openShell = vi.fn(async () => ({ exitCode: 7 }));
    const r = await cli(['shell', 'hermes', 'ls', '-la', '--json'], fakeToolkit({ openShell }));
    expect(r.code).toBe(7);
    expect(openShell).toHaveBeenCalledWith({
      name: 'hermes',
      tty: false,
      command: ['ls', '-la', '--json'],
      user: undefined,
    });
  });

  it('passes --user; options after the agent go to the command (an ACP client adds --yolo there)', async () => {
    const openShell = vi.fn(async () => ({ exitCode: 0 }));
    const r = await cli(
      ['shell', '-u', 'root', 'hermes', 'hermes', '--yolo', 'acp'],
      fakeToolkit({ openShell }),
    );
    expect(r.out).toBe('');
    expect(openShell).toHaveBeenCalledWith({
      name: 'hermes',
      tty: false,
      command: ['hermes', '--yolo', 'acp'],
      user: 'root',
    });
  });
});

describe('mount add mode', () => {
  it('passes --rw as read-write', async () => {
    const addMount = vi.fn(async () => ({
      agent: 'hermes',
      name: 'p',
      hostPath: '/h/p',
      readOnly: false,
      active: true,
    }));
    await cli(['mount', 'add', '--rw', 'hermes', '/h/p'], fakeToolkit({ addMount }));
    expect(addMount).toHaveBeenCalledWith({
      agent: 'hermes',
      hostPath: '/h/p',
      name: undefined,
      readOnly: false,
    });
  });
});

describe('ls', () => {
  it('is a global short form of agents list', async () => {
    const listAgents = vi.fn(async () => [agentInfo]);
    const r = await cli(['ls'], fakeToolkit({ listAgents }));
    expect(r.out).toMatch(/hermes\s+custom\s+-\s+running/);
  });
});

describe('same path and acp', () => {
  it('mount add --same-path passes samePath', async () => {
    const addMount = vi.fn(async () => ({
      agent: 'hermes',
      name: 'p',
      hostPath: '/h/p',
      readOnly: false,
      samePath: true,
      active: true,
    }));
    const r = await cli(['mount', 'add', '--rw', '--same-path', 'hermes', '/h/p'], fakeToolkit({ addMount }));
    expect(addMount).toHaveBeenCalledWith({
      agent: 'hermes',
      hostPath: '/h/p',
      name: undefined,
      readOnly: false,
      samePath: true,
    });
    expect(r.out).toBe('/h/p -> hermes:/mnt/dyn/p and /h/p (rw)\n');
  });

  it('acp runs the ACP program and prints nothing on standard output', async () => {
    const runAcp = vi.fn(async () => ({ exitCode: 0 }));
    const r = await cli(['acp', 'hermes'], fakeToolkit({ runAcp }));
    expect(runAcp).toHaveBeenCalledWith({ name: 'hermes', args: [] });
    expect(r.out).toBe('');
    expect(r.code).toBe(0);
  });
});
