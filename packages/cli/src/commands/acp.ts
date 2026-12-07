import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['acp'],
  summary: 'Run the ACP program of an agent (for editors such as bb), on standard input and output',
  description:
    'Start the Agent Client Protocol program of the agent (hermes: hermes acp) in its running workload. ' +
    'The program talks JSON-RPC on standard input and output, so an ACP client can use this as its agent ' +
    'command. No port is opened. Messages and errors of agent-manager go to standard error only.\n' +
    'With --auto-mount, the directory of each session becomes available in the workload at its host path: ' +
    'a host directory is attached read-write (a saved same-path mount), and a temporary or missing path ' +
    'becomes an empty directory. Opening a project in the editor then gives the agent write access to it.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'args', required: false, variadic: true, description: 'arguments for the ACP program' },
  ],
  options: [
    {
      flags: '--auto-mount',
      description: 'attach the directory of each session at its host path (read-write)',
    },
    {
      flags: '-c, --container <name>',
      description: 'the container, if the agent has more than one (name or ID)',
    },
  ],
  passThrough: true,
  examples: [
    'agent-manager acp hermes                # the agent command for bb or another ACP client',
    'agent-manager acp --auto-mount hermes   # also attach the project of each session',
  ],
  async run(ctx, args, opts) {
    const result = await ctx.toolkit().runAcp({
      name: str(args, 'agent'),
      args: list(args, 'args'),
      ...(opts.autoMount === true ? { autoMount: true } : {}),
      ...(typeof opts.container === 'string' ? { container: opts.container } : {}),
    });
    return result.exitCode;
  },
});
