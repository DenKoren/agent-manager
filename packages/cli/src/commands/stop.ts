import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['stop'],
  summary: 'Stop the workload of an agent (its access stays saved)',
  args: [{ name: 'agent', complete: 'agent' }],
  examples: ['agent-manager stop hermes'],
  async run(ctx, args) {
    const name = str(args, 'agent');
    await ctx.toolkit().stopAgent({ name });
    ctx.print({ stopped: name }, () => `${paint(ctx.output, 'green', 'Stopped')} ${name}.`);
    return 0;
  },
});
