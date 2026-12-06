import { stopWorkload } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const stopAgent = defineOperation<{ name: string }, void>({
  name: 'stopAgent',
  summary: 'Stop the workload of an agent (its access stays saved)',
  async run(ctx, { name }) {
    await stopWorkload(ctx, await requireRecord(ctx, name));
  },
});
