import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { workloadContainers } from '../agent/containers.js';
import { defineOperation } from '../operation.js';
import { assertNetworkName } from '../validate.js';
import { requireManagedNetwork, requireRecord } from './shared.js';

export const disconnectNetwork = defineOperation<{ agent: string; network: string }, void>({
  name: 'disconnectNetwork',
  summary: 'Disconnect the workload of an agent from a Docker network',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    const name = assertNetworkName(input.network);
    if (!(await ctx.docker.network(name))) {
      throw new SandboxError(SandboxErrorCode.NetworkNotFound, `network '${name}' not found`);
    }
    for (const c of await workloadContainers(ctx, record)) {
      if (c.networks.includes(name)) await ctx.docker.disconnect(name, c.name);
    }
    if (record.networks.includes(name)) {
      record.networks = record.networks.filter((n) => n !== name);
      await ctx.state.put(record);
    }
  },
});
