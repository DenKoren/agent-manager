import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'connect'],
  summary: 'Connect the workload to a full Docker network',
  description:
    'The workload can then reach ALL containers and ports on NETWORK. If NETWORK is not internal ' +
    '(for example, "bridge"), the workload also gets full internet access. For one port, use "net allow".',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'network', complete: 'network' },
  ],
  async run(ctx, args) {
    const agent = str(args, 'agent');
    const result = await ctx.toolkit().connectNetwork({ agent, network: str(args, 'network') });
    if (!result.internal && !ctx.json) {
      ctx.output.stderr(
        `${paint(ctx.output, 'yellow', 'warning:')} ${result.network} is not internal. ${agent} now has full internet access.\n`,
      );
    }
    ctx.print(result, () => `Connected ${agent} to ${result.network}.`);
    return 0;
  },
});
