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
const agentInfo = {
  name: 'hermes',
  createdAt: '2026-01-01T00:00:00.000Z',
  workload: 'running' as const,
  mounts: 1,
  ports: 2,
  web: 0,
  networks: 0,
};

/** A toolkit whose methods are mocks. Each test sets the methods that it needs. */
function fakeToolkit(overrides: Partial<Record<keyof Toolkit, unknown>> = {}): Toolkit {
  const base: Record<string, unknown> = { getSettings: vi.fn(async () => settings) };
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
    expect(table.out).toMatch(/NAME\s+WORKLOAD\s+MOUNTS/);
    expect(table.out).toMatch(/hermes\s+running\s+1\s+2/);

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
    const r = await cli(['add', '--ro', 'hermes', '/h/docs', 'refs'], fakeToolkit({ addMount }));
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
    const r = await cli(['prepare', 'hermes'], fakeToolkit({ prepareAgent }));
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
    expect((await cli(['add', 'hermes'])).code).toBe(2);
  });

  it('answers "__complete" from the toolkit', async () => {
    const listAgents = vi.fn(async () => [agentInfo]);
    const r = await cli(['__complete', '--', 'ls', ''], fakeToolkit({ listAgents }));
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
