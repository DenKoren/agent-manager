import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const deleteAgent = defineOperation<{ name: string; force?: boolean }, void>({
  name: 'deleteAgent',
  summary: 'Remove an agent and all of its access (with force: also its workload)',
  async run(ctx, { name, force }) {
    const record = await requireRecord(ctx, name);
    if (!force && (await ctx.docker.container(name))) {
      throw new SandboxError(
        SandboxErrorCode.AgentInUse,
        `the workload '${name}' exists. Remove it first (docker rm -f ${name}), or use --force.`,
      );
    }
    await agentType(record.type).remove(ctx, record);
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
