import { formatAgents } from '../format.js';
import { defineCommand } from '../spec.js';

export default defineCommand({
  path: ['agents', 'list'],
  aliases: ['ls'],
  summary: 'List all agents',
  async run(ctx) {
    const agents = await ctx.toolkit().listAgents();
    ctx.print(agents, () => formatAgents(ctx.output, agents));
    return 0;
  },
});
