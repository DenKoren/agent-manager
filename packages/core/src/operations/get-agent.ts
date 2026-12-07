import { workloadContainers } from '../agent/containers.js';
import { defineOperation } from '../operation.js';
import { type AgentSummary, agentInfo, requireRecord } from './shared.js';

export const getAgent = defineOperation<{ name: string }, AgentSummary>({
  name: 'getAgent',
  summary: 'Show one agent',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    return agentInfo(record, await workloadContainers(ctx, record));
  },
});
