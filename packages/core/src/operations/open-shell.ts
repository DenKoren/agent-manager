import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

/** Start bash if the image has it, else sh. */
export const INTERACTIVE_SHELL = 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi';

export interface OpenShellInput {
  name: string;
  /** Give the shell a terminal ("-t"). Use it when the standard input is a terminal. */
  tty?: boolean;
  /** A command to run instead of the interactive shell. */
  command?: string[];
}

/**
 * Open an interactive shell in the running workload of an agent. The shell is
 * connected to the terminal of this process. Fails with WORKLOAD_MISSING or
 * WORKLOAD_NOT_RUNNING.
 */
export const openShell = defineOperation<OpenShellInput, { exitCode: number }>({
  name: 'openShell',
  summary: 'Open an interactive shell (bash) in the running workload of an agent',
  async run(ctx, input) {
    await requireRecord(ctx, input.name);
    const container = await ctx.docker.container(input.name);
    if (!container) {
      throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${input.name}' not found`);
    }
    if (!container.running) {
      throw new SandboxError(
        SandboxErrorCode.WorkloadNotRunning,
        `workload '${input.name}' is not running. Start it with "agent-manager start ${input.name}".`,
      );
    }
    const command = input.command?.length ? input.command : ['sh', '-c', INTERACTIVE_SHELL];
    const result = await ctx.docker.raw(
      ['exec', '-i', ...(input.tty ? ['-t'] : []), input.name, ...command],
      {
        inheritStdio: true,
      },
    );
    return { exitCode: result.code };
  },
});
