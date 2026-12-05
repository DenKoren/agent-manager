import { formatPrepare } from '../format.js';
import { defineCommand, str } from '../spec.js';

export const prepareDescription =
  'Make the agent ready for its workload. For a new name, make the agent (as "agents create").\n' +
  'For an existing agent, restore all of its saved access: directories, port grants, the web allowlist, ' +
  'internet mode and network connections. You can run it many times.\n' +
  'Run it after each restart of the computer (or OrbStack), before you start the workload.';

export default defineCommand({
  path: ['agents', 'prepare'],
  summary: 'Make an agent ready: create it, or restore all of its saved access',
  description: prepareDescription,
  args: [{ name: 'agent', complete: 'agent' }],
  examples: ['agent-manager agents prepare hermes', 'agent-manager prepare hermes && docker compose up -d'],
  async run(ctx, args) {
    const toolkit = ctx.toolkit();
    const result = await toolkit.prepareAgent({ name: str(args, 'agent') });
    const setup = await toolkit.getWorkloadSetup({ name: result.agent.name });
    ctx.print({ ...result, setup }, () => formatPrepare(ctx.output, result, setup));
    return result.issues.length > 0 ? 1 : 0;
  },
});
