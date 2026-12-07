import { type ConnectResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { workloadContainers } from '../agent/containers.js';
import { defineOperation } from '../operation.js';
import { assertNetworkName } from '../validate.js';
import { requireManagedNetwork, requireRecord } from './shared.js';

export const connectNetwork = defineOperation<{ agent: string; network: string }, ConnectResult>({
  name: 'connectNetwork',
  summary: 'Connect the workload of an agent to a full Docker network',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    const name = assertNetworkName(input.network);
    const network = await ctx.docker.network(name);
    if (!network) throw new SandboxError(SandboxErrorCode.NetworkNotFound, `network '${name}' not found`);
    const containers = await workloadContainers(ctx, record);
    if (containers.length === 0)
      throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${record.name}' not found`);
    for (const c of containers) if (!c.networks.includes(name)) await ctx.docker.connect(name, c.name);
    if (name !== ctx.network.name(record.name) && !record.networks.includes(name)) {
      record.networks.push(name);
      await ctx.state.put(record);
    }
    return { network: name, internal: network.internal };
  },
});
