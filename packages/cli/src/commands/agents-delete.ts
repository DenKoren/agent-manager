import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['agents', 'delete'],
  aliases: ['rm'],
  summary: 'Remove an agent and all of its access',
  description:
    'Remove the drop zone, the network, the proxy, the forwarders and the saved state of the agent.\n' +
    'The workload container must be removed first, or use --force. Files in the host directories are not deleted.',
  args: [{ name: 'agent', complete: 'agent' }],
  options: [{ flags: '-f, --force', description: 'also remove the workload container' }],
  async run(ctx, args, opts) {
    const name = str(args, 'agent');
    await ctx.toolkit().deleteAgent({ name, force: opts.force === true });
    ctx.print({ deleted: name }, () => `${paint(ctx.output, 'green', 'Deleted')} agent ${name}.`);
    return 0;
  },
});
