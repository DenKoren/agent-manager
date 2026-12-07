import { str as arg, defineCommand, optionValue } from '../spec.js';
import { formatStart, startExitCode } from './start-output.js';
import {
  agentOptions,
  COMMANDS_HELP,
  configureOption,
  specFromOptions,
  typeHelp,
  typeOption,
} from './type-options.js';

export default defineCommand({
  path: ['start'],
  summary: 'Restore an agent, then start its workload (with --type: make a new agent)',
  description:
    'Restore all saved access of the agent, then start its workload with its start command ' +
    '(hermes: docker compose up; with no start command: the existing container). Use it after a restart ' +
    'of the computer or OrbStack.\n' +
    'If the agent does not exist, give --type to make it. The options change the saved settings.\n' +
    `${COMMANDS_HELP}\nTypes:\n${typeHelp()}`,
  args: [{ name: 'agent', complete: 'agent' }],
  options: [typeOption, ...agentOptions, configureOption],
  examples: [
    'agent-manager start hermes',
    'agent-manager start hermes --type hermes --path ~/src/hermes-agent',
    'agent-manager start hermes-2 --type hermes --group team',
    `agent-manager start box --type custom --start-command 'docker start box || eval "docker run -d $AGM_DOCKER_RUN_ARGS alpine sleep infinity"'`,
  ],
  async run(ctx, args, opts) {
    const spec = specFromOptions(arg(args, 'agent'), opts, optionValue(opts, 'type'));
    const result = await ctx.toolkit().startAgent({ ...spec, interactive: !ctx.json });
    ctx.print(result, () => formatStart(ctx.output, result));
    return startExitCode(result);
  },
});
