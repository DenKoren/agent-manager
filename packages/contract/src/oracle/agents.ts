import { describe, expect, it } from 'vitest';
import { SandboxErrorCode } from '../errors.js';
import { expectSandboxError, type OracleSuite } from './support.js';

/** Properties of the agent life cycle: create, prepare, list and delete. */
export function agentProperties(s: OracleSuite): void {
  describe('agents', () => {
    /**
     * A new agent is in the list. Its name is unique: a second "create" with
     * the same name fails, and the first agent does not change.
     */
    it('a created agent is listed, and its name cannot be created again', async () => {
      const h = s.harness();
      const name = s.track(h.agentName('create'));
      const result = await h.manager.createAgent({ name });
      expect(result.created).toBe(true);
      expect(result.issues).toEqual([]);
      expect((await h.manager.listAgents()).map((a) => a.name)).toContain(name);
      await expectSandboxError(h.manager.createAgent({ name }), SandboxErrorCode.AgentExists);
      expect((await h.manager.getAgent({ name })).name).toBe(name);
    });

    /**
     * "prepare" with a new name makes the agent. "prepare" with an existing
     * name does not fail and keeps all saved access of the agent.
     */
    it('prepare makes a new agent, and keeps the access of an existing agent', async () => {
      const h = s.harness();
      const name = s.track(h.agentName('prepare'));
      expect((await h.manager.prepareAgent({ name })).created).toBe(true);

      const dir = await h.makeHostDir({ 'f.txt': 'x' });
      const service = await h.startHostService('pong');
      await h.manager.addMount({ agent: name, hostPath: dir, name: 'data', readOnly: true });
      await h.manager.allowPort({ agent: name, target: { host: 'localhost', port: service.port } });

      const again = await h.manager.prepareAgent({ name });
      expect(again.created).toBe(false);
      expect(again.issues).toEqual([]);
      expect(again.agent.mounts).toBe(1);
      expect(again.agent.ports).toBe(1);
      const mounts = await h.manager.listMounts({ agent: name });
      expect(mounts.map((m) => [m.name, m.readOnly])).toEqual([['data', true]]);
    });

    /**
     * An agent cannot be deleted while its workload exists. A deleted agent is
     * not in the list, and its name can be used again. The new agent has none
     * of the old access.
     */
    it('a deleted agent is gone, and a new agent with its name has no old access', async () => {
      const h = s.harness();
      const name = await s.agent('delete');
      const dir = await h.makeHostDir({ 'f.txt': 'x' });
      await h.manager.addMount({ agent: name, hostPath: dir });
      await h.startWorkload(name);

      await expectSandboxError(h.manager.deleteAgent({ name }), SandboxErrorCode.AgentInUse);
      await h.removeWorkload(name);
      await h.manager.deleteAgent({ name });

      expect((await h.manager.listAgents()).map((a) => a.name)).not.toContain(name);
      await expectSandboxError(h.manager.getAgent({ name }), SandboxErrorCode.AgentNotFound);
      await expectSandboxError(h.manager.deleteAgent({ name }), SandboxErrorCode.AgentNotFound);

      await h.manager.createAgent({ name });
      expect(await h.manager.listMounts({ agent: name })).toEqual([]);
      const access = await h.manager.getNetworkAccess({ agent: name });
      expect(access.ports).toEqual([]);
      expect(access.web).toEqual([]);
    });

    /** "delete" with force removes the workload too, then the agent. */
    it('delete with force removes the workload and the agent', async () => {
      const h = s.harness();
      const name = await s.agent('delete-force');
      await h.startWorkload(name);
      await h.manager.deleteAgent({ name, force: true });
      expect((await h.manager.listAgents()).map((a) => a.name)).not.toContain(name);
      await h.manager.createAgent({ name });
      expect((await h.manager.getAgent({ name })).workload).toBe('missing');
    });

    /**
     * The workloads of one group can reach each other. A workload with no group
     * (or in another group) cannot reach them.
     */
    it('workloads in one group can reach each other, and other workloads cannot', async (ctx) => {
      const h = s.harness();
      if (!h.startWorkloadService) {
        ctx.skip();
        return;
      }
      const group = `g${h.agentName('grp').replace(/[^a-z0-9]/g, '')}`;
      const one = s.track(h.agentName('group-one'));
      const two = s.track(h.agentName('group-two'));
      const outsider = await s.agent('group-out');
      await h.manager.createAgent({ name: one, group });
      await h.manager.createAgent({ name: two, group });
      expect((await h.manager.getAgent({ name: one })).group).toBe(group);

      await h.startWorkload(one);
      const probeTwo = await h.startWorkload(two);
      const probeOut = await h.startWorkload(outsider);
      const service = await h.startWorkloadService(one, 'from-one');

      expect(await probeTwo.tcpRequest(service.host, service.port)).toBe('from-one');
      expect(await probeOut.tcpRequest(service.host, service.port)).toBeNull();
    });

    /** Names that are not safe for the backend are refused. */
    it('incorrect agent names are refused', async () => {
      const h = s.harness();
      for (const name of ['', 'a b', '-x', '../x', 'a/b']) {
        await expectSandboxError(h.manager.createAgent({ name }), SandboxErrorCode.InvalidArgument);
      }
    });

    /** The agent information shows the state of the workload. */
    it('agent information shows whether the workload is missing, running or stopped', async () => {
      const h = s.harness();
      const name = await s.agent('state');
      expect((await h.manager.getAgent({ name })).workload).toBe('missing');
      await h.startWorkload(name);
      expect((await h.manager.getAgent({ name })).workload).toBe('running');
      await h.stopWorkload(name);
      expect((await h.manager.getAgent({ name })).workload).toBe('stopped');
    });
  });
}
