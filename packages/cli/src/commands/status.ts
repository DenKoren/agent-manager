import { formatAccess, formatAgentHeader, formatMounts, formatSetup } from '../format.js';
import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['status'],
  summary: 'Show all information about an agent: workload, mounts, network access and setup',
  args: [{ name: 'agent', complete: 'agent' }],
  examples: ['agent-manager status hermes', 'agent-manager status hermes --json'],
  async run(ctx, args) {
    const status = await ctx.toolkit().getAgentStatus({ name: str(args, 'agent') });
    ctx.print(status, () => {
      const o = ctx.output;
      return [
        formatAgentHeader(o, status.agent),
        '',
        paint(o, 'bold', 'Mounts'),
        formatMounts(o, status.mounts, status.setup.mountTarget),
        '',
        formatAccess(o, status.network, status.setup.env.HTTPS_PROXY ?? ''),
        '',
        paint(o, 'bold', 'Workload setup'),
        formatSetup(o, status.setup),
      ].join('\n');
    });
    return 0;
  },
});
