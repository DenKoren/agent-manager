import { formatPrepare } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['agents', 'create'],
  summary: 'Make a new agent with no access (fails if the name is used)',
  description:
    'Make the drop zone, the internal network and the web proxy of a new agent.\n' +
    'At the start, the agent has no access. Grant access with "agent-manager add" and "agent-manager net ...".\n' +
    'To restore an existing agent after a restart, use "agent-manager prepare".',
  args: [{ name: 'agent', description: 'name of the agent and of its workload container' }],
  examples: ['agent-manager agents create hermes'],
  async run(ctx, args) {
    const toolkit = ctx.toolkit();
    const result = await toolkit.createAgent({ name: str(args, 'agent') });
    const settings = await toolkit.getSettings();
    ctx.print(result, () => formatPrepare(ctx.output, result, settings));
    return 0;
  },
});
