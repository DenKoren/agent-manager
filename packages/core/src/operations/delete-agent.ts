import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { ownsContainer, workloadContainers } from '../agent/containers.js';
import { removeWorkload } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const deleteAgent = defineOperation<{ name: string; force?: boolean }, void>({
  name: 'deleteAgent',
  summary: 'Remove an agent and all of its access (with force: also its workload)',
  async run(ctx, { name, force }) {
    const record = await requireRecord(ctx, name);
    if (!force && (await workloadContainers(ctx, record)).length > 0) {
      throw new SandboxError(
        SandboxErrorCode.AgentInUse,
        ownsContainer(record)
          ? `the workload '${name}' exists. Remove it first (docker rm -f ${name}), or use --force.`
          : `agent '${name}' has workload containers. Use --force (the containers stay: another program owns them).`,
      );
    }
    await removeWorkload(ctx, record);
    await ctx.forwarders.removeAll(name);
    await ctx.proxy.remove(name);
    await ctx.network.remove(name);
    await ctx.zone.remove(name);
    await ctx.state.delete(name);
    // Remove the group network when its last agent is gone.
    if (record.group && !(await ctx.state.list()).some((r) => r.group === record.group)) {
      await ctx.network.removeGroup(record.group).catch(() => {});
    }
  },
});
