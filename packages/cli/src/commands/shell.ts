import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['shell'],
  summary: 'Open an interactive shell (bash) in the running workload of an agent',
  description:
    'Run bash in the workload container (sh if the image has no bash), connected to this terminal. ' +
    'It fails if the workload is not running. Give a command to run it instead of the shell. ' +
    'Commands run as the user of the agent type (hermes: "hermes"); use --user root for root.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'command', required: false, variadic: true, description: 'a command instead of the shell' },
  ],
  options: [
    { flags: '-u, --user <user>', description: 'the user in the container (default: the agent user)' },
    {
      flags: '-c, --container <name>',
      description: 'the container, if the agent has more than one (name or ID)',
    },
  ],
  passThrough: true,
  examples: [
    'agent-manager shell hermes',
    'agent-manager shell hermes ls -la /mnt/dyn',
    'agent-manager shell --user root hermes apt-get update',
    'agent-manager shell hermes hermes acp      # the agent command for bb or another ACP client',
  ],
  async run(ctx, args, options) {
    const result = await ctx.toolkit().openShell({
      name: str(args, 'agent'),
      tty: process.stdin.isTTY === true && process.stdout.isTTY === true,
      command: list(args, 'command'),
      user: typeof options.user === 'string' ? options.user : undefined,
      ...(typeof options.container === 'string' ? { container: options.container } : {}),
    });
    return result.exitCode;
  },
});
