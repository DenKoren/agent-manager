import { describe, expect, it } from 'vitest';
import { parseContainer, parseNetwork, runArgs } from '../../src/backend/docker.js';
import { Docker } from '../../src/index.js';
import { FakeRunner } from './fake-runner.js';

describe('Docker wrapper', () => {
  it('builds "docker run" arguments in a fixed order', () => {
    expect(
      runArgs({
        image: 'img',
        name: 'n',
        detach: true,
        network: 'bridge',
        restart: 'unless-stopped',
        labels: { a: '1' },
        env: { E: 'v' },
        command: ['sh', '-c', 'x'],
      }),
    ).toEqual([
      'run',
      '-d',
      '--name',
      'n',
      '--network',
      'bridge',
      '--restart',
      'unless-stopped',
      '--label',
      'a=1',
      '-e',
      'E=v',
      'img',
      'sh',
      '-c',
      'x',
    ]);
  });

  it('parses container and network inspect output', () => {
    const c = parseContainer({
      Id: 'id1',
      Name: '/hermes',
      State: { Running: true, Status: 'running', Pid: 42 },
      Config: { Labels: { k: 'v' } },
      Mounts: [{ Source: '/srv/x', Destination: '/mnt/dyn', Propagation: 'rslave', RW: true }],
      NetworkSettings: { Networks: { 'agm-hermes': {} } },
    });
    expect(c).toMatchObject({ name: 'hermes', running: true, pid: 42, networks: ['agm-hermes'] });
    expect(c.mounts[0]).toEqual({
      source: '/srv/x',
      destination: '/mnt/dyn',
      propagation: 'rslave',
      readWrite: true,
    });
    const n = parseNetwork({
      Name: 'net',
      Internal: true,
      IPAM: { Config: [{ Subnet: '10.0.0.0/24' }, { Subnet: 'fd00::/64' }] },
    });
    expect(n).toEqual({ name: 'net', internal: true, subnets: ['10.0.0.0/24'], labels: {} });
  });

  it('returns null for a container that does not exist', async () => {
    const runner = new FakeRunner().when(['container', 'inspect'], {
      code: 1,
      stderr: 'Error: No such container: x',
    });
    expect(await new Docker(runner).container('x')).toBeNull();
  });

  it('reports BACKEND_UNAVAILABLE when the daemon does not respond', async () => {
    const runner = new FakeRunner().on(() => ({
      code: 1,
      stderr: 'Cannot connect to the Docker daemon at unix:///x',
    }));
    await expect(new Docker(runner).ping()).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' });
  });

  it('reports BACKEND_FAILURE with the docker error text', async () => {
    const runner = new FakeRunner().on(() => ({ code: 1, stderr: 'boom' }));
    await expect(new Docker(runner).start('x')).rejects.toMatchObject({
      code: 'BACKEND_FAILURE',
      message: 'docker start failed: boom',
    });
  });

  it('ignores "no such container" when it removes a container', async () => {
    const runner = new FakeRunner().when(['rm'], { code: 1, stderr: 'Error: No such container: x' });
    await expect(new Docker(runner).remove('x')).resolves.toBeUndefined();
  });
});
