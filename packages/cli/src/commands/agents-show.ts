import { formatAgent, formatCompose, formatDockerRun } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['agents', 'show'],
  summary: 'Show an agent and what its workload container needs',
  description:
    'Show the agent, then the setup of its workload container: name, network, drop zone and proxy. ' +
    'It also prints the "docker run" flags and a Docker Compose service that you can copy.\n' +
    'With --compose or --docker, print only that part, so that you can write it to a file.',
  args: [{ name: 'agent', complete: 'agent' }],
  options: [
    { flags: '--compose', description: 'print only a Docker Compose file (valid YAML)' },
    { flags: '--docker', description: 'print only the "docker run" command' },
    { flags: '-i, --image <image>', description: 'the image for --compose and --docker' },
  ],
  examples: [
    'agent-manager agents show hermes',
    'agent-manager agents show hermes --compose --image hermes-image > compose.yaml',
    'agent-manager agents show hermes --docker --image alpine:3.22',
  ],
  async run(ctx, args, opts) {
    const toolkit = ctx.toolkit();
    const name = str(args, 'agent');
    const image = typeof opts.image === 'string' ? opts.image : undefined;
    const setup = await toolkit.getWorkloadSetup({ name });
    if (opts.compose === true) {
      ctx.output.stdout(`${formatCompose(setup, image)}\n`);
      return 0;
    }
    if (opts.docker === true) {
      ctx.output.stdout(`${formatDockerRun(setup, image)}\n`);
      return 0;
    }
    const agent = await toolkit.getAgent({ name });
    ctx.print({ agent, setup, compose: formatCompose(setup, image) }, () =>
      formatAgent(ctx.output, agent, setup),
    );
    return 0;
  },
});
