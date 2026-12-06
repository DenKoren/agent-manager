import { str as arg, defineCommand } from '../spec.js';
import { formatStatus } from './status.js';
import { agentOptions, COMMANDS_HELP, specFromOptions } from './type-options.js';

export default defineCommand({
  path: ['agents', 'set'],
  summary: 'Change the commands and settings of an agent (they apply at the next start)',
  description:
    'Save new commands, a workload user, type options or a group for an agent. The workload does not ' +
    `restart: the commands apply at the next "start", "stop", "shell" or "acp".\n${COMMANDS_HELP}`,
  args: [{ name: 'agent', complete: 'agent' }],
  options: agentOptions,
  examples: [
    "agent-manager agents set box --start-command 'docker compose -f ~/box/compose.yml up -d'",
    "agent-manager agents set box --acp-command 'my-agent acp' --user app",
    "agent-manager agents set hermes --stop-command ''      # use the command of the type again",
  ],
  async run(ctx, args, opts) {
    const status = await ctx.toolkit().updateAgent(specFromOptions(arg(args, 'agent'), opts));
    ctx.print(status, () => formatStatus(ctx.output, status));
    return 0;
  },
});
