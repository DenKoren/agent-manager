import type { PrepareResult } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { workloadSetup } from './get-workload-setup.js';
import { prepareAgent } from './prepare-agent.js';
import { syncLinks } from './shared.js';

export interface RunAgentInput {
  name: string;
  /** "docker run" arguments: options, the image and the command. */
  dockerArgs: string[];
  /** Connect the workload to the terminal (for "-it"). */
  interactive?: boolean;
}

export interface RunAgentResult {
  prepare: PrepareResult;
  exitCode: number;
  /** Output of "docker run" (the container ID for "-d"). Empty for an interactive workload. */
  output: string;
}

/** Prepare the agent, then start a new workload container in its sandbox. */
export const runAgent = defineOperation<RunAgentInput, RunAgentResult>({
  name: 'runAgent',
  summary: 'Prepare an agent, then start a new Docker workload for it',
  async run(ctx, input) {
    assertAgentName(input.name);
    const prepare = await prepareAgent.run(ctx, { name: input.name });
    const group = (await ctx.state.get(input.name))?.group;
    const args = ['run', ...workloadSetup(ctx, input.name, group).dockerRunArgs, ...input.dockerArgs];
    const result = await ctx.docker.raw(args, { inheritStdio: input.interactive ?? false });
    // A detached workload runs now: make the links of the "same path" mounts.
    const record = await ctx.state.get(input.name);
    if (result.code === 0 && record && (await ctx.docker.container(input.name))?.running) {
      prepare.issues.push(...(await syncLinks(ctx, record)));
    }
    return { prepare, exitCode: result.code, output: result.stdout.trim() || result.stderr.trim() };
  },
});
