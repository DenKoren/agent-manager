import { defineOperation } from '../operation.js';
import { type AgentSummary, agentInfo } from './shared.js';

export const listAgents = defineOperation<void, AgentSummary[]>({
  name: 'listAgents',
  summary: 'List all agents',
  async run(ctx) {
    const records = await ctx.state.list();
    return Promise.all(records.map(async (r) => agentInfo(r, await ctx.docker.container(r.name))));
  },
});
