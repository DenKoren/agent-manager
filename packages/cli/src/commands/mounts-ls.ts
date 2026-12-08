import { formatMounts } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['mounts', 'ls'],
  aliases: ['list'],
  summary: 'List the directories of an agent',
  args: [{ name: 'agent', complete: 'agent' }],
  async run(ctx, args) {
    const toolkit = ctx.toolkit();
    const agent = str(args, 'agent');
    const mounts = await toolkit.listMounts({ agent });
    const { mountTarget } = await toolkit.getWorkloadSetup({ name: agent });
    ctx.print(mounts, () => formatMounts(ctx.output, mounts, mountTarget));
    return 0;
  },
});
