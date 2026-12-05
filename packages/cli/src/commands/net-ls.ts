import { formatAccess } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'ls'],
  summary: 'Show all network access of an agent',
  args: [{ name: 'agent', complete: 'agent' }],
  async run(ctx, args) {
    const toolkit = ctx.toolkit();
    const access = await toolkit.getNetworkAccess({ agent: str(args, 'agent') });
    const { proxyUrl } = await toolkit.getSettings();
    ctx.print(access, () => formatAccess(ctx.output, access, proxyUrl));
    return 0;
  },
});
