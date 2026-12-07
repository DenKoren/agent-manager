import type { MountInfo, NetworkAccess } from '@agent-manager/contract';
import { workloadContainers } from '../agent/containers.js';
import type { AgentCommands } from '../agent/record.js';
import { type WorkloadSetup, workloadSetup } from '../agent/setup.js';
import { agentCommands } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { getNetworkAccess } from './get-network-access.js';
import { listMounts } from './list-mounts.js';
import { type AgentSummary, agentInfo, requireRecord } from './shared.js';

export interface AgentStatus {
  agent: AgentSummary;
  mounts: MountInfo[];
  network: NetworkAccess;
  setup: WorkloadSetup;
  /** The commands of the agent: of its type, replaced by its own commands. */
  commands: AgentCommands;
  /** The keys of the commands that the agent has (not from its type). */
  ownCommands: string[];
}

/** All information about one agent: the agent, its workload, mounts, network access and setup. */
export const getAgentStatus = defineOperation<{ name: string }, AgentStatus>({
  name: 'getAgentStatus',
  summary: 'Show all information about one agent',
  async run(ctx, { name }) {
    const record = await requireRecord(ctx, name);
    const [containers, mounts, network] = await Promise.all([
      workloadContainers(ctx, record),
      listMounts.run(ctx, { agent: name }),
      getNetworkAccess.run(ctx, { agent: name }),
    ]);
    return {
      agent: agentInfo(record, containers),
      mounts,
      network,
      setup: workloadSetup(ctx, name, record.group),
      commands: agentCommands(ctx, record),
      ownCommands: Object.keys(record.commands),
    };
  },
});
