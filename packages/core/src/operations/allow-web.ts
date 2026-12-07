import { defineOperation } from '../operation.js';
import { assertWebPattern } from '../validate.js';
import { ensureNetworking, requireManagedNetwork, requireRecord, syncProxy } from './shared.js';

export const allowWeb = defineOperation<{ agent: string; patterns: string[] }, string[]>({
  name: 'allowWeb',
  summary: 'Add domain patterns to the web allowlist of an agent',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    const patterns = input.patterns.map(assertWebPattern);
    for (const p of patterns) if (!record.web.includes(p)) record.web.push(p);
    await ensureNetworking(ctx, record.name);
    await syncProxy(ctx, record);
    await ctx.state.put(record);
    return [...record.web];
  },
});
