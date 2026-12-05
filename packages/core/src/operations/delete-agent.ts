import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const deleteAgent = defineOperation<{ name: string; force?: boolean }, void>({
  name: 'deleteAgent',
  summary: 'Remove an agent and all of its access (with force: also its workload container)',
  async run(ctx, { name, force }) {
    await requireRecord(ctx, name);
    if (await ctx.docker.container(name)) {
      if (!force) {
        throw new SandboxError(
          SandboxErrorCode.AgentInUse,
          `the workload '${name}' exists. Remove it first (docker rm -f ${name}), or use --force.`,
        );
      }
      await ctx.docker.remove(name);
    }
    await ctx.forwarders.removeAll(name);
    await ctx.proxy.remove(name);
    await ctx.network.remove(name);
    await ctx.zone.remove(name);
    await ctx.state.delete(name);
  },
});
