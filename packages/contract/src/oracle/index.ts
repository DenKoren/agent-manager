import { afterAll, afterEach, beforeAll, describe } from 'vitest';
import type { OracleHarness } from '../harness.js';
import { agentProperties } from './agents.js';
import { directoryProperties } from './directories.js';
import { networkProperties } from './network.js';
import { persistenceProperties } from './persistence.js';
import type { OracleOptions, OracleSuite } from './support.js';

export { expectSandboxError, type OracleOptions } from './support.js';

/**
 * Register the oracle tests: the abstract properties of a `SandboxManager`.
 * Call it in a Vitest test file of an implementation, with a function that
 * makes the harness for that implementation.
 *
 * @example
 *   sandboxOracle(() => makeDockerHarness(), { timeoutMs: 180_000 });
 */
export function sandboxOracle(setup: () => Promise<OracleHarness>, options: OracleOptions = {}): void {
  const timeoutMs = options.timeoutMs ?? 120_000;
  let harness: OracleHarness | undefined;
  let tracked: string[] = [];

  const suite: OracleSuite = {
    timeoutMs,
    harness() {
      if (!harness) throw new Error('The oracle harness is not ready.');
      return harness;
    },
    track(name) {
      tracked.push(name);
      return name;
    },
    async agent(label) {
      const h = suite.harness();
      const name = suite.track(h.agentName(label));
      await h.manager.createAgent({ name });
      return name;
    },
  };

  describe('agent manager oracle', { timeout: timeoutMs }, () => {
    beforeAll(async () => {
      harness = await setup();
    }, timeoutMs);

    afterEach(async () => {
      const names = tracked;
      tracked = [];
      for (const name of names) {
        await harness?.removeWorkload(name).catch(() => {});
        await harness?.manager.deleteAgent({ name }).catch(() => {});
      }
    }, timeoutMs);

    afterAll(async () => {
      await harness?.dispose();
    }, timeoutMs);

    agentProperties(suite);
    directoryProperties(suite);
    networkProperties(suite);
    persistenceProperties(suite);
  });
}
