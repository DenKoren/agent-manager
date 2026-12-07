import { defineOperation } from '../operation.js';
import { assertWebPattern } from '../validate.js';
import { ensureNetworking, requireManagedNetwork, requireRecord, syncProxy } from './shared.js';

export const denyWeb = defineOperation<{ agent: string; patterns: string[] }, string[]>({
  name: 'denyWeb',
  summary: 'Remove domain patterns from the web allowlist of an agent',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    const patterns = input.patterns.map(assertWebPattern);
    record.web = record.web.filter((p) => !patterns.includes(p));
    await ensureNetworking(ctx, record.name);
    await syncProxy(ctx, record);
    await ctx.state.put(record);
    return [...record.web];
  },
});
