import type { AgentSpec } from '../agent/spec.js';
import { defineOperation } from '../operation.js';
import { type AgentStatus, getAgentStatus } from './get-agent-status.js';
import { upsertAgent } from './prepare-agent.js';
import { requireRecord } from './shared.js';

/**
 * Change the saved settings of an agent: commands, type options and group.
 * The access is restored (a new group connects the networks); the workload
 * does not restart, so the commands apply at the next start.
 */
export const updateAgent = defineOperation<Omit<AgentSpec, 'type'>, AgentStatus>({
  name: 'updateAgent',
  summary: 'Change the commands and settings of an agent (they apply at the next start)',
  async run(ctx, spec) {
    await requireRecord(ctx, spec.name);
    await upsertAgent(ctx, spec);
    return getAgentStatus.run(ctx, { name: spec.name });
  },
});
