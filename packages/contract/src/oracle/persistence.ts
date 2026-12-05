import { describe, expect, it } from 'vitest';
import type { OracleSuite } from './support.js';

/** Properties of saved access across host restarts. */
export function persistenceProperties(s: OracleSuite): void {
  describe('persistence', () => {
    /**
     * After a host restart, "prepare" restores all saved access of the agent:
     * directories (with their mode), port grants and the web allowlist.
     * The workload gets the access when it starts again.
     */
    it('prepare after a host restart restores directories, port grants and web access', async () => {
      const h = s.harness();
      const agent = await s.agent('persist');
      const rw = await h.makeHostDir({ 'f.txt': 'rw-data' });
      const ro = await h.makeHostDir({ 'f.txt': 'ro-data' });
      const service = await h.startHostService('pong');
      await h.manager.addMount({ agent, hostPath: rw, name: 'rw' });
      await h.manager.addMount({ agent, hostPath: ro, name: 'ro', readOnly: true });
      await h.manager.allowPort({ agent, target: { host: 'localhost', port: service.port } });
      if (h.web) await h.manager.allowWeb({ agent, patterns: [h.web.allowed] });
      await h.startWorkload(agent);

      await h.restartHost();
      const result = await h.manager.prepareAgent({ name: agent });
      expect(result.created).toBe(false);
      expect(result.issues).toEqual([]);
      const probe = await h.startWorkload(agent);

      expect(await probe.readFile(`${probe.mountRoot}/rw/f.txt`)).toBe('rw-data');
      expect(await probe.writeFile(`${probe.mountRoot}/rw/new.txt`, 'x')).toBe(true);
      expect(await probe.readFile(`${probe.mountRoot}/ro/f.txt`)).toBe('ro-data');
      expect(await probe.writeFile(`${probe.mountRoot}/ro/new.txt`, 'x')).toBe(false);
      expect(await probe.tcpRequest('host', service.port)).toBe('pong');
      if (h.web) {
        expect(await probe.webReachable(h.web.allowed)).toBe(true);
        expect(await probe.webReachable(h.web.denied)).toBe(false);
      }
    });

    /** Access that was removed before the restart is not restored. */
    it('removed access stays removed after a host restart', async () => {
      const h = s.harness();
      const agent = await s.agent('persist-removed');
      const dir = await h.makeHostDir({ 'f.txt': 'x' });
      const service = await h.startHostService('pong');
      await h.manager.addMount({ agent, hostPath: dir, name: 'gone' });
      await h.manager.allowPort({ agent, target: { host: 'localhost', port: service.port } });
      await h.manager.removeMount({ agent, name: 'gone' });
      await h.manager.denyPort({ agent, alias: 'host' });

      await h.restartHost();
      await h.manager.prepareAgent({ name: agent });
      const probe = await h.startWorkload(agent);

      expect(await probe.readFile(`${probe.mountRoot}/gone/f.txt`)).toBeNull();
      expect(await probe.tcpRequest('host', service.port)).toBeNull();
      expect(await h.manager.listMounts({ agent })).toEqual([]);
    });

    /** Before "prepare", the saved directories are listed as not active. After "prepare", they are active. */
    it('saved directories are listed as not active after a restart until prepare', async () => {
      const h = s.harness();
      const agent = await s.agent('persist-list');
      const dir = await h.makeHostDir({});
      await h.manager.addMount({ agent, hostPath: dir, name: 'data' });

      await h.restartHost();
      expect((await h.manager.listMounts({ agent })).map((m) => [m.name, m.active])).toEqual([
        ['data', false],
      ]);
      await h.manager.prepareAgent({ name: agent });
      expect((await h.manager.listMounts({ agent })).map((m) => [m.name, m.active])).toEqual([
        ['data', true],
      ]);
    });

    /**
     * If a saved item cannot be restored, "prepare" reports it as an issue,
     * restores all other items and keeps the item saved.
     */
    it('prepare reports items that it cannot restore, and restores the others', async () => {
      const h = s.harness();
      const agent = await s.agent('persist-issue');
      const keep = await h.makeHostDir({ 'f.txt': 'kept' });
      const lost = await h.makeHostDir({ 'f.txt': 'lost' });
      await h.manager.addMount({ agent, hostPath: keep, name: 'keep' });
      await h.manager.addMount({ agent, hostPath: lost, name: 'lost' });

      await h.restartHost();
      await h.removeHostDir(lost);
      const result = await h.manager.prepareAgent({ name: agent });
      expect(result.issues.map((i) => [i.kind, i.item])).toEqual([['mount', 'lost']]);

      const probe = await h.startWorkload(agent);
      expect(await probe.readFile(`${probe.mountRoot}/keep/f.txt`)).toBe('kept');
      const mounts = await h.manager.listMounts({ agent });
      expect(mounts.map((m) => [m.name, m.active])).toEqual([
        ['keep', true],
        ['lost', false],
      ]);
    });

    /** Internet mode is saved, and "prepare" restores it after a host restart. */
    it('internet mode is restored after a host restart', async (ctx) => {
      const h = s.harness();
      if (!h.web) {
        ctx.skip();
        return;
      }
      const agent = await s.agent('persist-internet');
      await h.manager.setInternet({ agent, enabled: true });
      await h.restartHost();
      await h.manager.prepareAgent({ name: agent });
      const probe = await h.startWorkload(agent);
      expect(await probe.webReachable(h.web.denied)).toBe(true);
      expect((await h.manager.getNetworkAccess({ agent })).internet).toBe(true);
    });
  });
}
