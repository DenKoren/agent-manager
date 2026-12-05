import { sandboxOracle } from '@agent-manager/contract/oracle';
import { describe, it } from 'vitest';
import { makeDockerHarness } from './docker-harness.js';

// The contract properties, checked against the real implementation on OrbStack.
if (process.env.AGENT_MANAGER_E2E === '1') {
  sandboxOracle(makeDockerHarness, { timeoutMs: 180_000 });
} else {
  describe.skip('agent manager oracle (set AGENT_MANAGER_E2E=1 to run on OrbStack)', () => {
    it('needs OrbStack', () => {});
  });
}
