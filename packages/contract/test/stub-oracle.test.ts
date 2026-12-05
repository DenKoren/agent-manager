import { sandboxOracle } from '../src/oracle/index.js';
import { makeStubHarness } from './stub/stub-harness.js';

// The oracle must pass for the in-memory stub. This shows that the properties
// are consistent and do not depend on a specific backend.
sandboxOracle(async () => makeStubHarness(), { timeoutMs: 5_000 });
