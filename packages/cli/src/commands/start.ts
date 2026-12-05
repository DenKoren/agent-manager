import { str as arg, defineCommand } from '../spec.js';
import { formatStart, startExitCode } from './start-output.js';
import { agentOptions, str, typeHelp, typeOption, typeOptionValues } from './type-options.js';

export default defineCommand({
  path: ['start'],
  summary: 'Restore an agent, then start its workload (with --type: make a new agent)',
  description:
    'Restore all saved access of the agent, then start its workload the way its type does it ' +
    '(hermes: docker compose up; custom: the existing container). Use it after a restart of the ' +
    'computer or OrbStack.\n' +
    'If the agent does not exist, give --type to make it. The options change the saved settings.\n' +
    `Types:\n${typeHelp()}`,
  args: [{ name: 'agent', complete: 'agent' }],
  options: [typeOption, ...agentOptions],
  examples: [
    'agent-manager start hermes',
    'agent-manager start hermes --type hermes --path ~/src/hermes-agent',
    'agent-manager start hermes-2 --type hermes --group team',
  ],
  async run(ctx, args, opts) {
    const type = str(opts, 'type');
    const group = str(opts, 'group');
    const result = await ctx.toolkit().startAgent({
      name: arg(args, 'agent'),
      ...(type ? { type } : {}),
      ...(group ? { group } : {}),
      options: typeOptionValues(type, opts),
      interactive: !ctx.json,
    });
    ctx.print(result, () => formatStart(ctx.output, result));
    return startExitCode(result);
  },
});
