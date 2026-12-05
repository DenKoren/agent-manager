import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['acp'],
  summary: 'Run the ACP program of an agent (for editors such as bb), on standard input and output',
  description:
    'Start the Agent Client Protocol program of the agent (hermes: hermes-acp) in its running workload. ' +
    'The program talks JSON-RPC on standard input and output, so an ACP client can use this as its agent ' +
    'command. No port is opened. Messages and errors of agent-manager go to standard error only.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'args', required: false, variadic: true, description: 'arguments for the ACP program' },
  ],
  passThrough: true,
  examples: ['agent-manager acp hermes        # the agent command for bb or another ACP client'],
  async run(ctx, args) {
    const result = await ctx.toolkit().runAcp({ name: str(args, 'agent'), args: list(args, 'args') });
    return result.exitCode;
  },
});
