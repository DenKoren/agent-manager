import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['shell'],
  summary: 'Open an interactive shell (bash) in the running workload of an agent',
  description:
    'Run bash in the workload container (sh if the image has no bash), connected to this terminal. ' +
    'It fails if the workload is not running. Give a command to run it instead of the shell.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'command', required: false, variadic: true, description: 'a command instead of the shell' },
  ],
  passThrough: true,
  examples: ['agent-manager shell hermes', 'agent-manager shell hermes ls -la /mnt/dyn'],
  async run(ctx, args) {
    const result = await ctx.toolkit().openShell({
      name: str(args, 'agent'),
      tty: process.stdin.isTTY === true && process.stdout.isTTY === true,
      command: list(args, 'command'),
    });
    return result.exitCode;
  },
});
