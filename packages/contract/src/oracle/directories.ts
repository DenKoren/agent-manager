import { describe, expect, it } from 'vitest';
import { SandboxErrorCode } from '../errors.js';
import { expectSandboxError, type OracleSuite } from './support.js';

/** Properties of host directories that are attached to agents. */
export function directoryProperties(s: OracleSuite): void {
  describe('directories', () => {
    /**
     * A running workload gets a new host directory without a restart. The
     * workload can read the files and write new files. The host sees the new
     * files at once.
     */
    it('a running workload gets a new read-write directory without a restart', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-rw');
      const probe = await h.startWorkload(agent);
      const dir = await h.makeHostDir({ 'a.txt': 'alpha' });

      const mount = await h.manager.addMount({ agent, hostPath: dir, name: 'data' });
      expect(mount).toMatchObject({ agent, name: 'data', readOnly: false, active: true });

      expect(await probe.readFile(`${probe.mountRoot}/data/a.txt`)).toBe('alpha');
      expect(await probe.writeFile(`${probe.mountRoot}/data/b.txt`, 'beta')).toBe(true);
      expect(await h.readHostFile(`${dir}/b.txt`)).toBe('beta');
    });

    /**
     * A started workload gets a new host directory without a restart in
     * read-only mode. The workload cannot write the directory after the mount,
     * and it loses access to the directory after the unmount.
     */
    it('a read-only directory can be read but not written, and access stops after detach', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-ro');
      const probe = await h.startWorkload(agent);
      const dir = await h.makeHostDir({ 'a.txt': 'alpha' });

      await h.manager.addMount({ agent, hostPath: dir, name: 'docs', readOnly: true });
      expect(await probe.readFile(`${probe.mountRoot}/docs/a.txt`)).toBe('alpha');
      expect(await probe.writeFile(`${probe.mountRoot}/docs/a.txt`, 'changed')).toBe(false);
      expect(await probe.writeFile(`${probe.mountRoot}/docs/new.txt`, 'new')).toBe(false);
      expect(await h.readHostFile(`${dir}/a.txt`)).toBe('alpha');
      expect(await h.readHostFile(`${dir}/new.txt`)).toBeNull();

      await h.manager.removeMount({ agent, name: 'docs' });
      expect(await probe.readFile(`${probe.mountRoot}/docs/a.txt`)).toBeNull();
      expect(await h.readHostFile(`${dir}/a.txt`)).toBe('alpha');
    });

    /** Detaching one directory does not change the other directories of the agent. */
    it('detaching one directory does not change other directories', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-two');
      const probe = await h.startWorkload(agent);
      const one = await h.makeHostDir({ 'f.txt': 'one' });
      const two = await h.makeHostDir({ 'f.txt': 'two' });
      await h.manager.addMount({ agent, hostPath: one, name: 'one' });
      await h.manager.addMount({ agent, hostPath: two, name: 'two' });

      await h.manager.removeMount({ agent, name: 'one' });
      expect(await probe.readFile(`${probe.mountRoot}/one/f.txt`)).toBeNull();
      expect(await probe.readFile(`${probe.mountRoot}/two/f.txt`)).toBe('two');
      expect((await h.manager.listMounts({ agent })).map((m) => m.name)).toEqual(['two']);
    });

    /** A directory that is attached before the workload starts is visible when the workload starts. */
    it('a directory attached before the workload starts is visible in the workload', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-before');
      const dir = await h.makeHostDir({ 'f.txt': 'early' });
      const mount = await h.manager.addMount({ agent, hostPath: dir });
      const probe = await h.startWorkload(agent);
      expect(await probe.readFile(`${probe.mountRoot}/${mount.name}/f.txt`)).toBe('early');
    });

    /**
     * A "same path" directory appears at its host path in the workload, so that
     * the workload can use the absolute paths of the host. It works for a
     * running workload and for a workload that starts later. After detach, the
     * host path gives no access.
     */
    it('a same-path directory appears at its host path in the workload', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-same');
      const early = await h.makeHostDir({ 'f.txt': 'early' });
      await h.manager.addMount({ agent, hostPath: early, name: 'early', readOnly: true, samePath: true });
      const probe = await h.startWorkload(agent);
      expect(await probe.readFile(`${early}/f.txt`)).toBe('early');
      expect(await probe.writeFile(`${early}/x.txt`, 'x')).toBe(false);

      const live = await h.makeHostDir({ 'f.txt': 'live' });
      const mount = await h.manager.addMount({
        agent,
        hostPath: live,
        name: 'live',
        readOnly: false,
        samePath: true,
      });
      expect(mount.samePath).toBe(true);
      expect(await probe.readFile(`${live}/f.txt`)).toBe('live');
      expect(await probe.writeFile(`${live}/new.txt`, 'new')).toBe(true);
      expect(await h.readHostFile(`${live}/new.txt`)).toBe('new');
      expect(await probe.readFile(`${probe.mountRoot}/live/f.txt`)).toBe('live');

      await h.manager.removeMount({ agent, name: 'live' });
      expect(await probe.readFile(`${live}/f.txt`)).toBeNull();
    });

    /** The default mount name is the last part of the host path. */
    it('the default mount name is the last part of the host path', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-name');
      const dir = await h.makeHostDir({});
      const mount = await h.manager.addMount({ agent, hostPath: dir });
      expect(dir.endsWith(`/${mount.name}`)).toBe(true);
    });

    /**
     * The in-container mount root is a saved setting: mount `<name>` is at
     * `<root>/<name>`. A new root applies to a new workload, a workload that
     * exists keeps the path it started with, and an empty root restores the
     * default of the agent.
     */
    it('the in-container mount root can be set, applies to a new workload and can be reset', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-root');
      const dir = await h.makeHostDir({ 'f.txt': 'root-data' });
      await h.manager.addMount({ agent, hostPath: dir, name: 'data' });

      const first = await h.startWorkload(agent);
      const defaultRoot = first.mountRoot;
      expect(await first.readFile(`${defaultRoot}/data/f.txt`)).toBe('root-data');

      const changed = await h.manager.setMountTarget({ agent, root: '/data/dyn' });
      expect(changed).toMatchObject({
        agent,
        root: '/data/dyn',
        effective: '/data/dyn',
        restart: true,
      });
      // The workload that runs keeps the path it started with.
      expect(await first.readFile(`${defaultRoot}/data/f.txt`)).toBe('root-data');
      expect(await first.readFile('/data/dyn/data/f.txt')).toBeNull();

      // A new workload uses the new root.
      await h.removeWorkload(agent);
      const second = await h.startWorkload(agent);
      expect(second.mountRoot).toBe('/data/dyn');
      expect(await second.readFile('/data/dyn/data/f.txt')).toBe('root-data');
      expect(await second.writeFile('/data/dyn/data/new.txt', 'new')).toBe(true);
      expect(await h.readHostFile(`${dir}/new.txt`)).toBe('new');

      // An empty root restores the default.
      const reset = await h.manager.setMountTarget({ agent, root: '' });
      expect(reset).toMatchObject({ agent, root: '', effective: defaultRoot, restart: true });
      await h.removeWorkload(agent);
      const third = await h.startWorkload(agent);
      expect(third.mountRoot).toBe(defaultRoot);
      expect(await third.readFile(`${defaultRoot}/data/f.txt`)).toBe('root-data');

      // The saved root is kept when a mount changes.
      await h.manager.addMount({ agent, hostPath: dir, name: 'more' });
      expect(await third.readFile(`${defaultRoot}/more/f.txt`)).toBe('root-data');
    });

    /** Incorrect mount roots are refused with a specific error. */
    it('incorrect in-container mount roots are refused', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-root-errors');
      const dir = await h.makeHostDir({});
      await h.manager.addMount({ agent, hostPath: dir, name: 'data' });
      const before = await h.manager.setMountTarget({ agent, root: '/data/dyn' });
      expect(before).toMatchObject({ root: '/data/dyn', effective: '/data/dyn' });

      for (const root of ['relative/path', '/data/../dyn', '/', '/root', '/etc/ssl', '/proc']) {
        await expectSandboxError(h.manager.setMountTarget({ agent, root }), SandboxErrorCode.InvalidArgument);
      }
      await expectSandboxError(
        h.manager.setMountTarget({ agent: h.agentName('no-such-agent'), root: '/data/dyn' }),
        SandboxErrorCode.AgentNotFound,
      );
      // A refused root does not change the saved one: a new workload still uses it.
      await h.removeWorkload(agent);
      const probe = await h.startWorkload(agent);
      expect(probe.mountRoot).toBe('/data/dyn');
    });

    /** Incorrect mount requests are refused, and they do not change the existing mounts. */
    it('incorrect mount requests are refused with a specific error', async () => {
      const h = s.harness();
      const agent = await s.agent('dir-errors');
      const dir = await h.makeHostDir({});
      await h.manager.addMount({ agent, hostPath: dir, name: 'data' });

      await expectSandboxError(
        h.manager.addMount({ agent, hostPath: dir, name: 'data' }),
        SandboxErrorCode.MountExists,
      );
      await expectSandboxError(
        h.manager.addMount({ agent, hostPath: `${dir}/does-not-exist`, name: 'x' }),
        SandboxErrorCode.InvalidArgument,
      );
      await expectSandboxError(
        h.manager.addMount({ agent, hostPath: dir, name: '../escape' }),
        SandboxErrorCode.InvalidArgument,
      );
      await expectSandboxError(
        h.manager.removeMount({ agent, name: 'nothing' }),
        SandboxErrorCode.MountNotFound,
      );
      await expectSandboxError(
        h.manager.addMount({ agent: h.agentName('no-such-agent'), hostPath: dir }),
        SandboxErrorCode.AgentNotFound,
      );
      expect((await h.manager.listMounts({ agent })).map((m) => m.name)).toEqual(['data']);
    });
  });
}
