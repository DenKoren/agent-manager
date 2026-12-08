import type { MountInfo, NetworkAccess } from '@agent-manager/contract';
import { selectorText, workloadContainers } from '../agent/containers.js';
import type { AgentCommands } from '../agent/record.js';
import { type WorkloadSetup, workloadSetup } from '../agent/setup.js';
import { agentCommands, isStale, zoneMount } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { getNetworkAccess } from './get-network-access.js';
import { listMounts } from './list-mounts.js';
import { type AgentSummary, agentInfo, requireRecord } from './shared.js';

/** The version of the JSON form of the status. It changes when a field changes or goes. */
export const STATUS_API_VERSION = 2;

export interface WorkloadContainerStatus {
  name: string;
  id: string;
  running: boolean;
  /** The path where the container mounts the drop zone, or null if it does not mount it. */
  mountTarget: string | null;
  /** The propagation of the drop zone mount, or "missing" if the container does not bind the zone. */
  propagation: string;
  /** True if the container runs but cannot see the zone (it started before the zone). */
  stale: boolean;
}

export interface AgentStatus {
  apiVersion: number;
  agent: AgentSummary;
  /** How the tool finds the workload containers: a name or "label=...". */
  containerSelector: string;
  containers: WorkloadContainerStatus[];
  /** Who controls the network: this tool ("managed") or another program ("external"). */
  networkOwner: 'managed' | 'external';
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
    const setup = workloadSetup(ctx, record);
    const [containers, mounts, network] = await Promise.all([
      workloadContainers(ctx, record),
      listMounts.run(ctx, { agent: name }),
      getNetworkAccess.run(ctx, { agent: name }),
    ]);
    return {
      apiVersion: STATUS_API_VERSION,
      agent: agentInfo(record, containers),
      containerSelector: selectorText(record),
      containers: await Promise.all(
        containers.map(async (c) => {
          const mount = zoneMount(ctx, record.name, c);
          return {
            name: c.name,
            id: c.id,
            running: c.running,
            mountTarget: mount?.destination ?? null,
            propagation: mount?.propagation ?? 'missing',
            stale: await isStale(ctx, record, c),
          };
        }),
      ),
      networkOwner: record.network,
      mounts,
      network,
      setup,
      commands: agentCommands(ctx, record),
      ownCommands: Object.keys(record.commands),
    };
  },
});
