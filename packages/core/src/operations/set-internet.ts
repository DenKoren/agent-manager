import type { NetworkAccess } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { getNetworkAccess } from './get-network-access.js';
import { ensureNetworking, requireManagedNetwork, requireRecord, syncProxy } from './shared.js';

/**
 * Turn internet mode on or off. In internet mode, the web proxy permits all
 * public domains and ports. The host computer and private networks stay
 * refused: the proxy firewall blocks them. Port grants still work.
 */
export const setInternet = defineOperation<{ agent: string; enabled: boolean }, NetworkAccess>({
  name: 'setInternet',
  summary: 'Give an agent web access to the whole internet (not the host or private networks), or remove it',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    record.internet = input.enabled;
    await ensureNetworking(ctx, record.name);
    await syncProxy(ctx, record);
    await ctx.state.put(record);
    return getNetworkAccess.run(ctx, { agent: record.name });
  },
});
