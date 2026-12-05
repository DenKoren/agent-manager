import { formatPrepare } from '../format.js';
import { str as arg, defineCommand } from '../spec.js';
import { formatStart, startExitCode } from './start-output.js';
import { agentOptions, nameOption, str, typeArg, typeHelp, typeOptionValues } from './type-options.js';

export default defineCommand({
  path: ['agents', 'create'],
  summary: 'Make a new agent of a type (with --start: also start it)',
  description:
    'Make the drop zone, the internal network and the web proxy of a new agent. The type is also the ' +
    'default name. A new hermes agent gets internet mode; other agents start with no access.\n' +
    'With --start, also start the workload (hermes: docker compose up). It fails if the name is used.\n' +
    `Types:\n${typeHelp()}`,
  args: [typeArg],
  options: [
    nameOption,
    ...agentOptions,
    { flags: '-s, --start', description: 'start the workload after creation' },
  ],
  examples: [
    'agent-manager agent create hermes --path ~/src/hermes-agent --start',
    'agent-manager agent create hermes --name hermes-2 --group team --path ~/src/hermes-agent',
    'agent-manager agent create custom --name box',
  ],
  async run(ctx, args, opts) {
    const toolkit = ctx.toolkit();
    const type = arg(args, 'type');
    const group = str(opts, 'group');
    const spec = {
      type,
      name: str(opts, 'name') ?? type,
      ...(group ? { group } : {}),
      options: typeOptionValues(type, opts),
    };
    if (opts.start === true) {
      const result = await toolkit.startAgent({ ...spec, requireNew: true, interactive: !ctx.json });
      ctx.print(result, () => formatStart(ctx.output, result));
      return startExitCode(result);
    }
    const result = await toolkit.createAgent(spec);
    const setup = await toolkit.getWorkloadSetup({ name: result.agent.name });
    ctx.print({ ...result, setup }, () => formatPrepare(ctx.output, result, setup));
    return 0;
  },
});
