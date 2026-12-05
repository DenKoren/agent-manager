import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'web-deny'],
  summary: 'Remove domains from the web allowlist of an agent',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'patterns', variadic: true, complete: 'web-pattern' },
  ],
  async run(ctx, args) {
    const web = await ctx.toolkit().denyWeb({ agent: str(args, 'agent'), patterns: list(args, 'patterns') });
    ctx.print(
      web,
      () => `Web allowlist of ${str(args, 'agent')}: ${web.length ? web.join(', ') : '(empty)'}`,
    );
    return 0;
  },
});
