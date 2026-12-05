import { type PrepareResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { agentType } from '../agent-types/index.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { type AgentSpec, newAgentRecord, updateAgentRecord } from './agent-records.js';
import { restoreAgent } from './prepare-agent.js';
import { syncLinks } from './shared.js';

export interface StartAgentInput extends AgentSpec {
  /** Show the output of the start command in the terminal. */
  interactive?: boolean;
  /** Fail with AGENT_EXISTS if the agent exists (for "create --start"). */
  requireNew?: boolean;
}

export interface StartAgentResult {
  prepare: PrepareResult;
  /** True if the agent did not exist before. */
  created: boolean;
  /** Exit code of the start command of the agent type. */
  exitCode: number;
  /** Output of the start command. Empty when it ran in the terminal. */
  output: string;
}

/**
 * Restore an agent (or make it, if a type is given), then start its workload
 * the way its type does it. For example, for "hermes": internet mode on for a
 * new agent, the compose override, and "docker compose up".
 */
export const startAgent = defineOperation<StartAgentInput, StartAgentResult>({
  name: 'startAgent',
  summary: 'Restore an agent (or make it, with a type), then start its workload',
  async run(ctx, input) {
    const { interactive, requireNew, ...spec } = input;
    assertAgentName(spec.name);
    const existing = await ctx.state.get(spec.name);
    if (existing && requireNew) {
      throw new SandboxError(
        SandboxErrorCode.AgentExists,
        `agent '${spec.name}' exists. Start it with "start ${spec.name}".`,
      );
    }
    if (!existing && spec.type === undefined) {
      throw new SandboxError(
        SandboxErrorCode.AgentNotFound,
        `agent '${spec.name}' not found. To make it, give its type (for example, --type hermes).`,
      );
    }
    let prepare: PrepareResult;
    let record = existing;
    if (record) {
      const changed = await updateAgentRecord(record, spec);
      prepare = await restoreAgent(ctx, record, false, changed);
    } else {
      record = await newAgentRecord(spec);
      prepare = await restoreAgent(ctx, record, true);
    }
    const result = await agentType(record.type).start(ctx, record, { interactive: interactive ?? false });
    const issues = [...prepare.issues];
    if (result.exitCode === 0) issues.push(...(await syncLinks(ctx, record)));
    const agent = {
      ...prepare.agent,
      workload: result.exitCode === 0 ? ('running' as const) : prepare.agent.workload,
    };
    return { prepare: { ...prepare, agent, issues }, created: !existing, ...result };
  },
});
