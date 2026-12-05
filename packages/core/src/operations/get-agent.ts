import type { AgentInfo } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { agentInfo, requireRecord } from './shared.js';

export const getAgent = defineOperation<{ name: string }, AgentInfo>({
  name: 'getAgent',
  summary: 'Show one agent',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    return agentInfo(record, await ctx.docker.container(name));
  },
});
