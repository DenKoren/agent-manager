import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { runningContainers } from '../agent/containers.js';
import { defineOperation } from '../operation.js';
import { assertMountName } from '../validate.js';
import { requireRecord } from './shared.js';

export const removeMount = defineOperation<{ agent: string; name: string; force?: boolean }, void>({
  name: 'removeMount',
  summary: 'Detach a directory from an agent',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    assertMountName(input.name);
    const spec = record.mounts.find((m) => m.name === input.name);
    const saved = spec !== undefined;
    const active = (await ctx.zone.list(record.name)).some((m) => m.name === input.name);
    if (!saved && !active) {
      throw new SandboxError(
        SandboxErrorCode.MountNotFound,
        `agent '${record.name}' has no mount '${input.name}'`,
      );
    }
    if (spec?.samePath) {
      for (const container of await runningContainers(ctx, record))
        await ctx.links.unlink(container.name, spec);
    }
    if (active) await ctx.zone.unbind(record.name, input.name, input.force ?? false);
    if (saved) {
      record.mounts = record.mounts.filter((m) => m.name !== input.name);
      await ctx.state.put(record);
    }
  },
});
