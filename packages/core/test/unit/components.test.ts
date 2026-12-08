import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VmExit } from '../../src/backend/scripts.js';
import { decodeMountinfo, parseMountList } from '../../src/components/drop-zone.js';
import { sameSpec, socatTarget } from '../../src/components/forwarders.js';
import { createContext, newRecord, StateStore } from '../../src/index.js';
import { FakeRunner } from './fake-runner.js';

function context(runner: FakeRunner) {
  return createContext({ runner, env: {}, config: { stateDir: '/nonexistent' } });
}

describe('drop zone', () => {
  it('decodes mountinfo escapes', () => {
    expect(decodeMountinfo('a\\040b\\011c\\134d')).toBe('a b\tc\\d');
    expect(parseMountList('docs\t/Users/me/Тест\\040dir\tro\nw\t/x\trw\n')).toEqual([
      { name: 'docs', hostPath: '/Users/me/Тест dir', readOnly: true },
      { name: 'w', hostPath: '/x', readOnly: false },
    ]);
  });

  it('passes the bind arguments in order and maps exit codes to errors', async () => {
    const runner = new FakeRunner().on(() => ({ code: VmExit.WorkloadStale }));
    const ctx = context(runner);
    await expect(
      ctx.zone.bind(
        'a',
        { name: 'm', hostPath: '/h', readOnly: true },
        { mountTarget: '/mnt/dyn', workloadPid: 7 },
      ),
    ).rejects.toMatchObject({
      code: 'WORKLOAD_STALE',
    });
    const args = runner.calls[0]?.args ?? [];
    expect(args.slice(-6)).toEqual([
      '/h',
      '/srv/agent-manager/a/m',
      '1',
      '/srv/agent-manager',
      '7',
      '/mnt/dyn',
    ]);
    expect(args).toContain('--privileged');
    expect(args).toContain('none');
  });

  it('maps "not visible" and "already mounted"', async () => {
    const codes = [VmExit.HostPathNotVisible, VmExit.AlreadyMounted];
    const runner = new FakeRunner().on(() => ({ code: codes.shift() ?? 0 }));
    const ctx = context(runner);
    const spec = { name: 'm', hostPath: '/h', readOnly: false };
    const bind = { mountTarget: '/mnt/dyn' };
    await expect(ctx.zone.bind('a', spec, bind)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(ctx.zone.bind('a', spec, bind)).rejects.toMatchObject({ code: 'MOUNT_EXISTS' });
  });

  it('reports the entries that Docker made before the root existed', async () => {
    const runner = new FakeRunner().on(() => ({ stdout: 'STALE hermes\nSTALE other\n' }));
    expect(await context(runner).zone.setup()).toEqual(['hermes', 'other']);
  });
});

describe('forwarders', () => {
  it('compares specs without order', () => {
    const a = {
      alias: 'x',
      rules: [
        { port: 1, target: { host: 'h', port: 2 } },
        { port: 3, target: { host: 'h', port: 4 } },
      ],
      networks: ['n1', 'n2'],
    };
    const b = { alias: 'x', rules: [...a.rules].reverse(), networks: ['n2', 'n1'] };
    expect(sameSpec(a, b)).toBe(true);
    expect(sameSpec(a, { ...b, networks: ['n1'] })).toBe(false);
  });

  it('sends host-computer targets to host.docker.internal', () => {
    expect(socatTarget({ host: 'localhost', port: 5 })).toBe('host.docker.internal:5');
    expect(socatTarget({ host: 'db', port: 5 })).toBe('db:5');
  });

  it('keeps the old forwarder when the new one cannot be set up', async () => {
    const runner = new FakeRunner().when(['network', 'connect'], { code: 1, stderr: 'boom' });
    const ctx = context(runner);
    const spec = {
      alias: 'db',
      rules: [{ port: 5432, target: { host: 'localhost', port: 5432 } }],
      networks: [],
    };
    await expect(ctx.forwarders.apply('a', spec, '10.0.0.0/24')).rejects.toMatchObject({
      code: 'BACKEND_FAILURE',
    });
    const removed = runner.callsWith(['rm', '-f']).map((args) => args[2]);
    expect(removed).toEqual(['agm-a-fwd-db-new', 'agm-a-fwd-db-new']);
    expect(runner.callsWith(['rename'])).toEqual([]);
  });

  it('replaces the old forwarder only after the new one listens', async () => {
    const runner = new FakeRunner();
    const ctx = context(runner);
    const spec = {
      alias: 'db',
      rules: [{ port: 5432, target: { host: 'localhost', port: 5432 } }],
      networks: ['dev'],
    };
    await ctx.forwarders.apply('a', spec, '10.0.0.0/24');
    const order = runner.calls.map((c) => c.args.slice(0, 2).join(' '));
    expect(order).toEqual([
      'rm -f',
      'run -d',
      'network connect',
      'network connect',
      'exec agm-a-fwd-db-new',
      'rm -f',
      'rename agm-a-fwd-db-new',
    ]);
    const run = runner.callsWith(['run'])[0] ?? [];
    expect(run).toContain('LISTEN_RANGE=10.0.0.0/24');
    expect(run.at(-1)).toBe('5432=host.docker.internal:5432');
  });
});

describe('proxy', () => {
  it('replaces the allowlist and the CONNECT ports in one call', async () => {
    const runner = new FakeRunner();
    await context(runner).proxy.apply('a', ['example.com', 'db'], [443, 5432], true);
    const args = runner.callsWith(['exec'])[0] ?? [];
    expect(args.slice(0, 2)).toEqual(['exec', 'agm-a-proxy']);
    expect(args.slice(-7)).toEqual(['example.com', 'db', '--', '443', '5432', '--', '1']);
  });
});

describe('state store', () => {
  it('saves, lists and deletes records', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agm-unit-'));
    try {
      const store = new StateStore(dir);
      expect(await store.list()).toEqual([]);
      const record = newRecord('b');
      record.web.push('example.com');
      await store.put(record);
      await store.put(newRecord('a'));
      expect((await store.list()).map((r) => r.name)).toEqual(['a', 'b']);
      expect((await store.get('b'))?.web).toEqual(['example.com']);
      await store.delete('b');
      expect(await store.get('b')).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a damaged state file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agm-unit-'));
    try {
      const store = new StateStore(dir);
      await store.put(newRecord('x'));
      await writeFile(join(dir, 'agents', 'x.json'), '{');
      await expect(store.get('x')).rejects.toMatchObject({ code: 'BACKEND_FAILURE' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
