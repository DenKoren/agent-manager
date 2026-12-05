import { formatAgent } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['agents', 'show'],
  summary: 'Show one agent',
  args: [{ name: 'agent', complete: 'agent' }],
  async run(ctx, args) {
    const agent = await ctx.toolkit().getAgent({ name: str(args, 'agent') });
    ctx.print(agent, () => formatAgent(ctx.output, agent));
    return 0;
  },
});
