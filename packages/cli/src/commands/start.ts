import { accessSummary, formatIssues } from '../format.js';
import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['start'],
  summary: 'Prepare an agent, then start its stopped workload',
  description:
    'Restore the saved access of the agent, then start its existing workload container.\n' +
    'Use it after a restart of the computer (or OrbStack) instead of "docker start".',
  args: [{ name: 'agent', complete: 'agent' }],
  async run(ctx, args) {
    const result = await ctx.toolkit().startAgent({ name: str(args, 'agent') });
    ctx.print(result, () => {
      const a = result.agent;
      const head = `${paint(ctx.output, 'green', 'Started')} ${a.name}: ${accessSummary(a)}.`;
      return result.issues.length ? `${head}\n${formatIssues(ctx.output, result.issues)}` : head;
    });
    return result.issues.length > 0 ? 1 : 0;
  },
});
