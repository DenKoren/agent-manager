import { type WorkloadSetup, workloadSetup } from '../agent/setup.js';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const getWorkloadSetup = defineOperation<{ name: string }, WorkloadSetup>({
  name: 'getWorkloadSetup',
  summary: 'Show what a workload container needs: name, network, drop zone and proxy variables',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    return workloadSetup(ctx, name, record.group);
  },
});
