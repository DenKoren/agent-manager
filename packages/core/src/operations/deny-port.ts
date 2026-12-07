import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertAlias, assertPort } from '../validate.js';
import {
  ensureNetworking,
  requireManagedNetwork,
  requireRecord,
  syncForwarder,
  syncProxy,
} from './shared.js';

export const denyPort = defineOperation<{ agent: string; alias: string; port?: number }, void>({
  name: 'denyPort',
  summary: 'Remove a port grant (without a port: all ports of the alias)',
  async run(ctx, input) {
    const record = await requireRecord(ctx, input.agent);
    requireManagedNetwork(record);
    assertAlias(input.alias);
    if (input.port !== undefined) assertPort(input.port);
    const removed = record.ports.filter(
      (p) => p.alias === input.alias && (input.port === undefined || p.port === input.port),
    );
    if (removed.length === 0) {
      const what = input.port === undefined ? input.alias : `${input.alias}:${input.port}`;
      throw new SandboxError(
        SandboxErrorCode.GrantNotFound,
        `agent '${record.name}' has no access to '${what}'`,
      );
    }
    record.ports = record.ports.filter((p) => !removed.includes(p));

    const subnet = await ensureNetworking(ctx, record.name);
    await syncForwarder(ctx, record, input.alias, subnet);
    await syncProxy(ctx, record);
    await ctx.state.put(record);
  },
});
