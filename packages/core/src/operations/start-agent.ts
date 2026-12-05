import { type PrepareResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { prepareAgent } from './prepare-agent.js';
import { checkWorkloadMount } from './shared.js';

/** Prepare the agent, then start its existing workload. Use it after a host restart. */
export const startAgent = defineOperation<{ name: string }, PrepareResult>({
  name: 'startAgent',
  summary: 'Prepare an agent, then start its stopped workload',
  async run(ctx, { name }) {
    assertAgentName(name);
    const container = await ctx.docker.container(name);
    if (!container) throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${name}' not found`);
    checkWorkloadMount(ctx, name, container);
    const result = await prepareAgent.run(ctx, { name });
    if (!container.running) await ctx.docker.start(name);
    return { ...result, agent: { ...result.agent, workload: 'running' } };
  },
});
