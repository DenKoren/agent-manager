import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface RunOptions {
  /** Text for the standard input of the command. */
  input?: string;
  /** Time limit in milliseconds. */
  timeoutMs?: number;
  /** Connect the command to the terminal (for interactive commands). The result has no output. */
  inheritStdio?: boolean;
  /** Working directory of the command. */
  cwd?: string;
  /** Extra environment variables. The command also gets the environment of this process. */
  env?: Record<string, string>;
  /**
   * Like `inheritStdio`, but each line of the standard input of this process
   * goes through this function before the command gets it (in the same order).
   */
  transformInput?: (line: string) => Promise<string>;
  /** Give each line of the standard output to this function (the result has no output). */
  onStdoutLine?: (line: string) => void;
  /** Stop the command (SIGTERM) when this signal aborts. */
  signal?: AbortSignal;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs external commands. Tests replace it with a fake. */
export interface CommandRunner {
  run(command: string, args: readonly string[], options?: RunOptions): Promise<RunResult>;
}

/** Runs commands as child processes. It never throws: errors are in the result. */
export class ProcessRunner implements CommandRunner {
  run(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        stdio: options.transformInput
          ? ['pipe', 'inherit', 'inherit']
          : options.inheritStdio
            ? 'inherit'
            : ['pipe', 'pipe', 'pipe'],
        timeout: options.timeoutMs,
        ...(options.cwd ? { cwd: options.cwd } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.env ? { env: { ...process.env, ...options.env } } : {}),
      });
      let stdout = '';
      let stderr = '';
      const onLine = options.onStdoutLine;
      if (onLine && child.stdout) {
        createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }).on('line', onLine);
      } else {
        child.stdout?.on('data', (chunk: Buffer) => {
          stdout += chunk.toString();
        });
      }
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.name === 'AbortError') return; // "close" follows.
        resolve({ code: error.code === 'ENOENT' ? 127 : 1, stdout, stderr: `${command}: ${error.message}` });
      });
      child.on('close', (code, signal) => {
        resolve({ code: code ?? (signal ? 128 : 1), stdout, stderr });
      });
      const transform = options.transformInput;
      if (child.stdin && transform) {
        const stdin = child.stdin;
        let queue = Promise.resolve();
        const lines = createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
        lines.on('line', (line) => {
          queue = queue.then(async () => {
            stdin.write(`${await transform(line)}\n`);
          });
        });
        lines.on('close', () => {
          void queue.then(() => stdin.end());
        });
        stdin.on('error', () => lines.close());
      } else if (child.stdin) {
        if (options.input !== undefined) child.stdin.end(options.input);
        else child.stdin.end();
      }
    });
  }
}
