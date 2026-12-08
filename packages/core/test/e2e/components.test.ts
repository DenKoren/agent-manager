import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Context } from '../../src/index.js';
import { dockerProbe, ensureProbeImage, makeTestContext, PROBE_IMAGE } from './docker-harness.js';

// Each component, end to end on OrbStack, without the operations layer.
const e2e = process.env.AGENT_MANAGER_E2E === '1';

describe.skipIf(!e2e)('components on OrbStack', () => {
  let ctx: Context;
  let stateDir: string;
  let hostDir: string;
  let server: Server;
  let servicePort = 0;
  const agent = `c${Math.random().toString(36).slice(2, 7)}`;

  beforeAll(async () => {
    ({ ctx, stateDir } = await makeTestContext());
    await ensureProbeImage(ctx);
    await ctx.images.ensureNetImage();
    hostDir = await realpath(await mkdtemp(join(tmpdir(), 'agm-comp-')));
    await writeFile(join(hostDir, 'f.txt'), 'data');
    server = createServer((s) => s.end('pong\n'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servicePort = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await ctx.docker.remove(agent).catch(() => {});
    await ctx.forwarders.removeAll(agent).catch(() => {});
    await ctx.proxy.remove(agent).catch(() => {});
    await ctx.network.remove(agent).catch(() => {});
    await ctx.zone.remove(agent).catch(() => {});
    await ctx.zone.unmountRoot().catch(() => {});
    server.close();
    await rm(hostDir, { recursive: true, force: true });
    await rm(stateDir, { recursive: true, force: true });
  });

  it('agent network: is internal and has a subnet; ensure can run again', async () => {
    const info = await ctx.network.ensure(agent);
    expect(info.internal).toBe(true);
    expect(info.subnets[0]).toMatch(/^[0-9.]+\/[0-9]+$/);
    expect((await ctx.network.ensure(agent)).name).toBe(info.name);
  });

  it('drop zone: binds read-write and read-only into a running workload, lists and unbinds', async () => {
    expect(await ctx.zone.setup()).toEqual([]);
    await ctx.zone.ensure(agent);
    await ctx.docker.run({
      name: agent,
      image: PROBE_IMAGE,
      detach: true,
      network: ctx.network.name(agent),
      mounts: [
        `type=bind,src=${ctx.zone.zonePath(agent)},dst=${ctx.config.mountTarget},bind-propagation=rslave`,
      ],
      command: ['sleep', 'infinity'],
    });
    const container = await ctx.docker.container(agent);
    expect(await ctx.zone.workloadSees(agent, container?.pid ?? 0, ctx.config.mountTarget)).toBe(true);

    const probe = dockerProbe(ctx, agent);
    const bind = { mountTarget: ctx.config.mountTarget, workloadPid: container?.pid };
    await ctx.zone.bind(agent, { name: 'rw', hostPath: hostDir, readOnly: false }, bind);
    await ctx.zone.bind(agent, { name: 'ro', hostPath: hostDir, readOnly: true }, bind);
    expect(await probe.readFile('/mnt/dyn/rw/f.txt')).toBe('data');
    expect(await probe.writeFile('/mnt/dyn/ro/x.txt', 'x')).toBe(false);
    expect(await ctx.zone.list(agent)).toEqual([
      { name: 'rw', hostPath: hostDir, readOnly: false },
      { name: 'ro', hostPath: hostDir, readOnly: true },
    ]);
    await expect(
      ctx.zone.bind(
        agent,
        { name: 'rw', hostPath: hostDir, readOnly: false },
        {
          mountTarget: ctx.config.mountTarget,
        },
      ),
    ).rejects.toMatchObject({
      code: 'MOUNT_EXISTS',
    });
    await ctx.zone.unbind(agent, 'ro');
    expect(await probe.readFile('/mnt/dyn/ro/f.txt')).toBeNull();
    await expect(ctx.zone.unbind(agent, 'ro')).rejects.toMatchObject({ code: 'MOUNT_NOT_FOUND' });
  });

  it('proxy: refuses all domains at the start, then follows the allowlist', async () => {
    const network = await ctx.network.ensure(agent);
    await ctx.proxy.ensure(agent, network.subnets);
    const probe = dockerProbe(ctx, agent);
    const viaProxy = (domain: string) =>
      ctx.docker
        .exec(agent, [
          'sh',
          '-c',
          `curl -sS -m 10 -o /dev/null -w "%{http_code}" -x ${ctx.proxy.url()} https://${domain}/`,
        ])
        .then((r) => r.code === 0 && r.stdout !== '000');
    expect(await viaProxy('example.com')).toBe(false);
    await ctx.proxy.apply(agent, ['example.com'], [], false);
    expect(await ctx.proxy.patterns(agent)).toEqual(['example.com']);
    expect(await viaProxy('example.com')).toBe(true);
    expect(await viaProxy('example.org')).toBe(false);
    expect(await probe.webReachable('example.org')).toBe(false);
  });

  it('forwarders: forward a host port, accept only the agent subnet, and are removed', async () => {
    const network = await ctx.network.ensure(agent);
    const spec = {
      alias: 'svc',
      rules: [{ port: 4000, target: { host: 'localhost', port: servicePort } }],
      networks: [],
    };
    await ctx.forwarders.apply(agent, spec, network.subnets[0] ?? '');
    expect((await ctx.forwarders.list(agent)).map((f) => [f.alias, f.running])).toEqual([['svc', true]]);
    expect(await dockerProbe(ctx, agent).tcpRequest('svc', 4000)).toBe('pong');

    // A container on "bridge" (outside the agent subnet) is refused.
    const ip = await ctx.docker.ok([
      'inspect',
      '-f',
      '{{.NetworkSettings.Networks.bridge.IPAddress}}',
      ctx.forwarders.name(agent, 'svc'),
    ]);
    expect(ip).toMatch(/^[0-9.]+$/);
    const out = await ctx.docker.raw([
      'run',
      '--rm',
      PROBE_IMAGE,
      'sh',
      '-c',
      `nc -w 3 ${ip} 4000 </dev/null; echo end`,
    ]);
    expect(out.stdout.trim()).toBe('end');

    await ctx.forwarders.remove(agent, 'svc');
    expect(await ctx.forwarders.list(agent)).toEqual([]);
    expect(await dockerProbe(ctx, agent).tcpRequest('svc', 4000)).toBeNull();
  });
});
