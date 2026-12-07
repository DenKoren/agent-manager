import type { PrepareResult } from '@agent-manager/contract';
import type { AgentSpec } from '../agent/spec.js';
import { defineOperation } from '../operation.js';
import { type UpsertFlags, upsertAgent } from './prepare-agent.js';

export const createAgent = defineOperation<AgentSpec & UpsertFlags, PrepareResult>({
  name: 'createAgent',
  summary: 'Make a new agent of a type, with no access (fails if the name is used)',
  async run(ctx, spec) {
    return (await upsertAgent(ctx, spec, { mustBeNew: true })).prepare;
  },
});
