import { type PrepareResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { type AgentSpec, newAgentRecord } from './agent-records.js';
import { restoreAgent } from './prepare-agent.js';

export const createAgent = defineOperation<AgentSpec, PrepareResult>({
  name: 'createAgent',
  summary: 'Make a new agent of a type, with no access (fails if the name is used)',
  async run(ctx, spec) {
    assertAgentName(spec.name);
    if (await ctx.state.get(spec.name)) {
      throw new SandboxError(
        SandboxErrorCode.AgentExists,
        `agent '${spec.name}' exists. Use prepare to restore it.`,
      );
    }
    return restoreAgent(ctx, await newAgentRecord(spec), true);
  },
});
