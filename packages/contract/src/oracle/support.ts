import { expect } from 'vitest';
import { isSandboxError, type SandboxErrorCode } from '../errors.js';
import type { OracleHarness } from '../harness.js';

export interface OracleOptions {
  /** Time limit for one test, in milliseconds. Default: 120000. */
  timeoutMs?: number;
}

/** Shared state of one oracle run. The property files use it. */
export interface OracleSuite {
  harness(): OracleHarness;
  /** Make a new agent for the current test. The suite deletes it after the test. */
  agent(label: string): Promise<string>;
  /** Register an agent name that the test makes itself, so that the suite deletes it after the test. */
  track(name: string): string;
  readonly timeoutMs: number;
}

/** Expect that `promise` fails with a SandboxError that has `code`. */
export async function expectSandboxError(promise: Promise<unknown>, code: SandboxErrorCode): Promise<void> {
  let error: unknown;
  try {
    await promise;
  } catch (e) {
    error = e;
  }
  expect(error, `expected error ${code}`).toBeDefined();
  expect(isSandboxError(error), `expected a SandboxError, got: ${String(error)}`).toBe(true);
  expect((error as { code: string }).code).toBe(code);
}
