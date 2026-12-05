import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { checkWorkloadMount } from '../operations/shared.js';
import { defineAgentType } from './type.js';

/**
 * An agent whose workload container you make yourself: with
 * "agent-manager run", "docker run" or Docker Compose (see "agents show").
 */
export const customType = defineAgentType({
  type: 'custom',
  summary: 'A workload container that you make yourself (agent-manager run, docker run or compose)',
  options: {},
  internetByDefault: false,
  async normalize() {
    return {};
  },
  async start(ctx, record) {
    const container = await ctx.docker.container(record.name);
    if (!container) {
      throw new SandboxError(
        SandboxErrorCode.WorkloadMissing,
        `workload '${record.name}' not found. Make it with "agent-manager run ${record.name} -d IMAGE ..." ` +
          `or see "agent-manager agents show ${record.name}".`,
      );
    }
    checkWorkloadMount(ctx, record.name, container);
    if (!container.running) await ctx.docker.start(record.name);
    return { exitCode: 0, output: '' };
  },
  async stop(ctx, record) {
    const container = await ctx.docker.container(record.name);
    if (container?.running) await ctx.docker.stop(record.name);
  },
  async remove(ctx, record) {
    await ctx.docker.remove(record.name);
  },
});
