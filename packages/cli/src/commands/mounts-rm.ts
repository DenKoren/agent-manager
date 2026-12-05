import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['mounts', 'rm'],
  summary: 'Detach a directory from an agent',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'mountName', complete: 'mount' },
  ],
  options: [{ flags: '-f, --force', description: 'lazy unmount: use it if the directory is busy' }],
  async run(ctx, args, opts) {
    const agent = str(args, 'agent');
    const name = str(args, 'mountName');
    await ctx.toolkit().removeMount({ agent, name, force: opts.force === true });
    ctx.print(
      { agent, removed: name },
      () => `${paint(ctx.output, 'green', 'Detached')} ${name} from ${agent}.`,
    );
    return 0;
  },
});
