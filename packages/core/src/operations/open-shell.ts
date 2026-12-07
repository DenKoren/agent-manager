import { selectContainer } from '../agent/containers.js';
import { agentCommands } from '../agent/workload.js';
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
  /** The user in the container. Default: the workload user of the agent (hermes: "hermes"). */
  user?: string;
  /** The container, if the agent has more than one (a name or the start of an ID). */
  container?: string;
}

/**
 * Open an interactive shell (or run a command) in the running workload of an
 * agent, as the user of the agent type. The standard input and output are
 * connected to this process, so a command can also serve an ACP client. Fails
 * with WORKLOAD_MISSING or WORKLOAD_NOT_RUNNING, and with INVALID_ARGUMENT (a
 * list of the containers) if the agent has more than one and none is selected.
 */
export const openShell = defineOperation<OpenShellInput, { exitCode: number }>({
  name: 'openShell',
  summary: 'Open an interactive shell (bash) in the running workload of an agent',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.name);
    const container = await selectContainer(ctx, record, input.container);
    const command = input.command?.length ? input.command : ['sh', '-c', INTERACTIVE_SHELL];
    const user = input.user ?? agentCommands(ctx, record).user;
    const result = await ctx.docker.raw(
      ['exec', '-i', ...(input.tty ? ['-t'] : []), ...(user ? ['-u', user] : []), container.name, ...command],
      { inheritStdio: true },
    );
    return { exitCode: result.code };
  },
});
