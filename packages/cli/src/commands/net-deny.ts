import { parseAliasPort } from '@agent-manager/core';
import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'deny'],
  summary: 'Remove a port grant (without PORT: all ports of ALIAS)',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'grant', description: 'ALIAS or ALIAS:PORT', complete: 'alias' },
  ],
  async run(ctx, args) {
    const agent = str(args, 'agent');
    const { alias, port } = parseAliasPort(str(args, 'grant'));
    await ctx.toolkit().denyPort({ agent, alias, port });
    ctx.print(
      { agent, alias, port },
      () => `${paint(ctx.output, 'green', 'Removed')} access: ${agent} -> ${str(args, 'grant')}`,
    );
    return 0;
  },
});
