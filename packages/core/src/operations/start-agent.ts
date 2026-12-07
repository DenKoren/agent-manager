import type { PrepareResult } from '@agent-manager/contract';
import type { AgentSpec } from '../agent/spec.js';
import { startWorkload } from '../agent/workload.js';
import { defineOperation } from '../operation.js';
import { type UpsertFlags, upsertAgent } from './prepare-agent.js';
import { syncLinks } from './shared.js';

export interface StartAgentInput extends AgentSpec, UpsertFlags {
  /** Show the output of the start command in the terminal. */
  interactive?: boolean;
  /** Fail with AGENT_EXISTS if the agent exists (for "create --start"). */
  requireNew?: boolean;
}

export interface StartAgentResult {
  prepare: PrepareResult;
  /** True if the agent did not exist before. */
  created: boolean;
  /** Exit code of the start command. */
  exitCode: number;
  /** Output of the start command. Empty when it ran in the terminal. */
  output: string;
}

/**
 * Restore an agent (or make it, if a type is given), then start its workload:
 * the prepare step of the type, then the start command (of the record or the
 * type).
 */
export const startAgent = defineOperation<StartAgentInput, StartAgentResult>({
  name: 'startAgent',
  summary: 'Restore an agent (or make it, with a type), then start its workload',
  async run(ctx, input) {
    const { interactive, requireNew, ...spec } = input;
    const { record, prepare } = await upsertAgent(ctx, spec, { mustBeNew: requireNew, needsType: true });
    const { issues: startIssues, ...result } = await startWorkload(ctx, record, interactive ?? false);
    const issues = [...prepare.issues, ...startIssues];
    if (result.exitCode === 0 && startIssues.length === 0) issues.push(...(await syncLinks(ctx, record)));
    const agent = {
      ...prepare.agent,
      workload: result.exitCode === 0 ? ('running' as const) : prepare.agent.workload,
    };
    return { prepare: { ...prepare, agent, issues }, created: prepare.created, ...result };
  },
});
