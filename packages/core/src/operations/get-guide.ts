import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { newRecord } from '../agent/record.js';
import { workloadSetup } from '../agent/setup.js';
import type { Guide } from '../guides/guide.js';
import { guides, guideTopics } from '../guides/index.js';
import { defineOperation } from '../operation.js';
import { assertAgentName } from '../validate.js';

export interface GuideSummary {
  topic: string;
  summary: string;
}

export const listGuides = defineOperation<void, GuideSummary[]>({
  name: 'listGuides',
  summary: 'List the guides for running workloads in a sandbox',
  async run() {
    return Object.values(guides).map((g) => ({ topic: g.topic, summary: g.summary }));
  },
});

/**
 * A guide with the real names of the agent (network, drop zone, proxy). The
 * agent does not need to exist: the guide also tells how to make it.
 */
export const getGuide = defineOperation<{ topic: string; agent?: string }, Guide>({
  name: 'getGuide',
  summary: 'Show a guide for running a workload in a sandbox',
  async run(ctx, input) {
    const guide = guides[input.topic];
    if (!guide) {
      throw new SandboxError(
        SandboxErrorCode.InvalidArgument,
        `no guide '${input.topic}'. Guides: ${guideTopics.join(', ')}`,
      );
    }
    const agent = assertAgentName(input.agent ?? guide.defaultAgent);
    const saved = await ctx.state.get(agent);
    const record = saved ?? { ...newRecord(agent), type: guide.type ?? 'custom' };
    return guide.render(workloadSetup(ctx, record));
  },
});
