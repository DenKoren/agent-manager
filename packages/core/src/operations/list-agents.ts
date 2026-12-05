import type { AgentInfo } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { agentInfo } from './shared.js';

export const listAgents = defineOperation<void, AgentInfo[]>({
  name: 'listAgents',
  summary: 'List all agents',
  async run(ctx) {
    const records = await ctx.state.list();
    return Promise.all(records.map(async (r) => agentInfo(r, await ctx.docker.container(r.name))));
  },
});
