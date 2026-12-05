import { styleText } from 'node:util';

/** Where the CLI writes. Tests give a buffer. */
export interface Output {
  stdout(text: string): void;
  stderr(text: string): void;
  /** True if the output can use colors. */
  readonly color: boolean;
}

export function processOutput(env: Record<string, string | undefined> = process.env): Output {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    color: !!process.stdout.isTTY && !env.NO_COLOR && env.TERM !== 'dumb',
  };
}

/** An output that keeps the text. For tests. */
export function bufferOutput(): Output & { out: string; err: string } {
  const buffer = {
    out: '',
    err: '',
    color: false,
    stdout(text: string) {
      buffer.out += text;
    },
    stderr(text: string) {
      buffer.err += text;
    },
  };
  return buffer;
}

export type Style = 'red' | 'green' | 'yellow' | 'cyan' | 'gray' | 'bold' | 'dim';

/** Text with a style. No style if the output cannot use colors. */
export function paint(output: Output, style: Style, text: string): string {
  return output.color ? styleText(style, text, { validateStream: false }) : text;
}
