import { type PrepareResult, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { newRecord } from '../components/state-store.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';
import { restoreAgent } from './prepare-agent.js';

export const createAgent = defineOperation<{ name: string }, PrepareResult>({
  name: 'createAgent',
  summary: 'Make a new agent with no access (fails if the name is used)',
  async run(ctx, { name }) {
    assertAgentName(name);
    if (await ctx.state.get(name)) {
      throw new SandboxError(
        SandboxErrorCode.AgentExists,
        `agent '${name}' exists. Use prepare to restore it.`,
      );
    }
    return restoreAgent(ctx, newRecord(name), true);
  },
});
