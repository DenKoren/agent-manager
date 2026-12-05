import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['agents', 'delete'],
  aliases: ['rm'],
  summary: 'Remove an agent and all of its access',
  description:
    'Remove the drop zone, the network, the proxy, the forwarders and the saved state of the agent.\n' +
    'Remove the workload container first. Files in the host directories are not deleted.',
  args: [{ name: 'agent', complete: 'agent' }],
  async run(ctx, args) {
    const name = str(args, 'agent');
    await ctx.toolkit().deleteAgent({ name });
    ctx.print({ deleted: name }, () => `${paint(ctx.output, 'green', 'Deleted')} agent ${name}.`);
    return 0;
  },
});
