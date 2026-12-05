import { agentType } from '../agent-types/index.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const stopAgent = defineOperation<{ name: string }, void>({
  name: 'stopAgent',
  summary: 'Stop the workload of an agent (its access stays saved)',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    await agentType(record.type).stop(ctx, record);
  },
});
