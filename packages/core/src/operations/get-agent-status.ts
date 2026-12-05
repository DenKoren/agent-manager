import type { MountInfo, NetworkAccess } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { getAgent } from './get-agent.js';
import { getNetworkAccess } from './get-network-access.js';
import { type WorkloadSetup, workloadSetup } from './get-workload-setup.js';
import { listMounts } from './list-mounts.js';
import type { AgentSummary } from './shared.js';

export interface AgentStatus {
  agent: AgentSummary;
  mounts: MountInfo[];
  network: NetworkAccess;
  setup: WorkloadSetup;
}

/** All information about one agent: the agent, its workload, mounts, network access and setup. */
export const getAgentStatus = defineOperation<{ name: string }, AgentStatus>({
  name: 'getAgentStatus',
  summary: 'Show all information about one agent',
  async run(ctx, { name }) {
    const agent = await getAgent.run(ctx, { name });
    const [mounts, network] = await Promise.all([
      listMounts.run(ctx, { agent: name }),
      getNetworkAccess.run(ctx, { agent: name }),
    ]);
    return { agent, mounts, network, setup: workloadSetup(ctx, name, agent.group) };
  },
});
