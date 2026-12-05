import { type ConnectResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertNetworkName } from '../validate.js';
import { requireRecord } from './shared.js';

export const connectNetwork = defineOperation<{ agent: string; network: string }, ConnectResult>({
  name: 'connectNetwork',
  summary: 'Connect the workload of an agent to a full Docker network',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    const name = assertNetworkName(input.network);
    const network = await ctx.docker.network(name);
    if (!network) throw new SandboxError(SandboxErrorCode.NetworkNotFound, `network '${name}' not found`);
    const container = await ctx.docker.container(record.name);
    if (!container)
      throw new SandboxError(SandboxErrorCode.WorkloadMissing, `workload '${record.name}' not found`);
    if (!container.networks.includes(name)) await ctx.docker.connect(name, record.name);
    if (name !== ctx.network.name(record.name) && !record.networks.includes(name)) {
      record.networks.push(name);
      await ctx.state.put(record);
    }
    return { network: name, internal: network.internal };
  },
});
