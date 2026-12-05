import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const deleteAgent = defineOperation<{ name: string }, void>({
  name: 'deleteAgent',
  summary: 'Remove an agent and all of its access (the workload must be removed first)',
  async run(ctx, { name }) {
    await requireRecord(ctx, name);
    if (await ctx.docker.container(name)) {
      throw new SandboxError(SandboxErrorCode.AgentInUse, `the workload '${name}' exists. Remove it first.`);
    }
    await ctx.forwarders.removeAll(name);
    await ctx.proxy.remove(name);
    await ctx.network.remove(name);
    await ctx.zone.remove(name);
    await ctx.state.delete(name);
  },
});
