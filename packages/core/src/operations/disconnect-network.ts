import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertNetworkName } from '../validate.js';
import { requireRecord } from './shared.js';

export const disconnectNetwork = defineOperation<{ agent: string; network: string }, void>({
  name: 'disconnectNetwork',
  summary: 'Disconnect the workload of an agent from a Docker network',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    const name = assertNetworkName(input.network);
    if (!(await ctx.docker.network(name))) {
      throw new SandboxError(SandboxErrorCode.NetworkNotFound, `network '${name}' not found`);
    }
    const container = await ctx.docker.container(record.name);
    if (container?.networks.includes(name)) await ctx.docker.disconnect(name, record.name);
    if (record.networks.includes(name)) {
      record.networks = record.networks.filter((n) => n !== name);
      await ctx.state.put(record);
    }
  },
});
