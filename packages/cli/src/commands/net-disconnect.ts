import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'disconnect'],
  summary: 'Disconnect the workload from a Docker network',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'network', complete: 'network' },
  ],
  async run(ctx, args) {
    const agent = str(args, 'agent');
    const network = str(args, 'network');
    await ctx.toolkit().disconnectNetwork({ agent, network });
    ctx.print({ agent, network }, () => `Disconnected ${agent} from ${network}.`);
    return 0;
  },
});
