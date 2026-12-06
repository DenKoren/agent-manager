import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentCommands, requireRunning } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

/**
 * Run the ACP (Agent Client Protocol) command of an agent in its running
 * workload, as the workload user. Its standard input and output are connected
 * to this process, so that an ACP client (an editor such as bb) can use
 * "agent-manager acp NAME" as the agent command. No port is opened.
 */
export const runAcp = defineOperation<{ name: string; args?: string[] }, { exitCode: number }>({
  name: 'runAcp',
  summary: 'Run the ACP command of an agent in its workload, connected to standard input and output',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.name);
    const { acp, user } = agentCommands(ctx, record);
    if (!acp) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `agent '${input.name}' has no ACP command. Set it with "agent-manager agents set ${input.name} --acp-command CMD".`,
      );
    }
    await requireRunning(ctx, input.name);
    const result = await ctx.docker.raw(
      [
        'exec',
        '-i',
        ...(user ? ['-u', user] : []),
        input.name,
        'sh',
        '-c',
        `exec ${acp} "$@"`,
        'sh',
        ...(input.args ?? []),
      ],
      { inheritStdio: true },
    );
    return { exitCode: result.code };
  },
});
