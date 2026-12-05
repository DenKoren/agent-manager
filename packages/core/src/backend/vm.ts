import type { RunResult } from '../exec/runner.js';
import type { Docker } from './docker.js';

/**
 * Runs shell scripts in the mount namespace of the OrbStack VM. It uses a
 * short-lived privileged helper container with "nsenter -t 1 -m".
 * Arguments go to the script as $1, $2, ... This prevents quoting problems.
 */
export class VmShell {
  constructor(
    private readonly docker: Docker,
    private readonly image: string,
  ) {}

  run(script: string, args: readonly string[] = []): Promise<RunResult> {
    return this.docker.raw([
      'run',
      '--rm',
      '--privileged',
      '--pid=host',
      '--network',
      'none',
      this.image,
      'nsenter',
      '-t',
      '1',
      '-m',
      '--',
      'sh',
      '-c',
      script,
      'sh',
      ...args,
    ]);
  }
}
