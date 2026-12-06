import { homedir } from 'node:os';
import type { CommandRunner, RunResult } from '../exec/runner.js';

/** Runs the commands of agents (start, stop) on this computer with sh. */
export class HostCommands {
  constructor(private readonly runner: CommandRunner) {}

  /**
   * Run a command with "sh -c" in the home directory. With `interactive`, the
   * command is connected to the terminal and the result has no output.
   */
  run(command: string, env: Record<string, string>, interactive: boolean): Promise<RunResult> {
    return this.runner.run('sh', ['-c', command], { env, cwd: homedir(), inheritStdio: interactive });
  }
}
