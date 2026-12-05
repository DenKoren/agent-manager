import type { PrepareResult } from '@agent-manager/contract';
import type { Context } from '../context.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { prepareAgent } from './prepare-agent.js';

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

/** The "docker run" arguments that put a workload into the sandbox of the agent. */
export function sandboxRunArgs(ctx: Context, name: string): string[] {
  const proxy = ctx.proxy.url();
  const noProxy = 'localhost,127.0.0.1';
  const env = {
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    http_proxy: proxy,
    https_proxy: proxy,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
  };
  return [
    '--name',
    name,
    '--mount',
    `type=bind,src=${ctx.zone.zonePath(name)},dst=${ctx.config.mountTarget},bind-propagation=rslave`,
    '--network',
    ctx.network.name(name),
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
  ];
}

/** Prepare the agent, then start a new workload container in its sandbox. */
export const runAgent = defineOperation<RunAgentInput, RunAgentResult>({
  name: 'runAgent',
  summary: 'Prepare an agent, then start a new Docker workload for it',
  async run(ctx, input) {
    assertAgentName(input.name);
    const prepare = await prepareAgent.run(ctx, { name: input.name });
    const args = ['run', ...sandboxRunArgs(ctx, input.name), ...input.dockerArgs];
    const result = await ctx.docker.raw(args, { inheritStdio: input.interactive ?? false });
    return { prepare, exitCode: result.code, output: result.stdout.trim() || result.stderr.trim() };
  },
});
