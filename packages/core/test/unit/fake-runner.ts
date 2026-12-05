import type { CommandRunner, RunOptions, RunResult } from '../../src/index.js';

type Handler = (args: readonly string[], options?: RunOptions) => Partial<RunResult> | undefined;

/**
 * A command runner for unit tests. It records all calls. The first handler
 * that returns a result answers a call; with no handler, the call succeeds
 * with empty output.
 */
export class FakeRunner implements CommandRunner {
  readonly calls: { command: string; args: string[]; options?: RunOptions }[] = [];
  private readonly handlers: Handler[] = [];

  on(handler: Handler): this {
    this.handlers.push(handler);
    return this;
  }

  /** Answer calls whose arguments start with `prefix`. */
  when(prefix: readonly string[], result: Partial<RunResult>): this {
    return this.on((args) => (prefix.every((p, i) => args[i] === p) ? result : undefined));
  }

  async run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult> {
    this.calls.push({ command, args: [...args], ...(options ? { options } : {}) });
    for (const handler of this.handlers) {
      const result = handler(args, options);
      if (result) return { code: 0, stdout: '', stderr: '', ...result };
    }
    return { code: 0, stdout: '', stderr: '' };
  }

  /** The arguments of all calls that start with `prefix`. */
  callsWith(prefix: readonly string[]): string[][] {
    return this.calls.map((c) => c.args).filter((args) => prefix.every((p, i) => args[i] === p));
  }
}
