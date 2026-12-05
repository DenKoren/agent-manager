import type { MountInfo } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { requireRecord } from './shared.js';

export const listMounts = defineOperation<{ agent: string }, MountInfo[]>({
  name: 'listMounts',
  summary: 'List the directories of an agent',
  async run(ctx, { agent }) {
    const record = await requireRecord(ctx, agent);
    const active = await ctx.zone.list(agent);
    return record.mounts.map((m) => {
      const a = active.find((x) => x.name === m.name);
      return { ...m, agent, active: !!a && a.hostPath === m.hostPath && a.readOnly === m.readOnly };
    });
  },
});
