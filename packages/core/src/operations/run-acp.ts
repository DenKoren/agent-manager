import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

/**
 * Run the ACP (Agent Client Protocol) program of an agent in its running
 * workload. Its standard input and output are connected to this process, so
 * that an ACP client (an editor such as bb) can use "agent-manager acp NAME"
 * as the agent command. No port is opened.
 */
export const runAcp = defineOperation<{ name: string; args?: string[] }, { exitCode: number }>({
  name: 'runAcp',
  summary: 'Run the ACP program of an agent in its workload, connected to standard input and output',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.name);
    const type = agentType(record.type);
    if (!type.acp) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `agents of the type '${type.type}' have no ACP program`,
      );
    }
    const container = await ctx.docker.container(input.name);
    if (!container)
      throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${input.name}' not found`);
    if (!container.running) {
      throw new SandboxError(
        SandboxErrorCode.WorkloadNotRunning,
        `workload '${input.name}' is not running. Start it with "agent-manager start ${input.name}".`,
      );
    }
    const user = type.acp.user ? ['-u', type.acp.user] : [];
    const result = await ctx.docker.raw(
      ['exec', '-i', ...user, input.name, ...type.acp.command, ...(input.args ?? [])],
      { inheritStdio: true },
    );
    return { exitCode: result.code };
  },
});
