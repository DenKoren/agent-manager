import type { Toolkit } from '@agent-manager/core';
import type { Output } from './output.js';

/** What the shell completion offers for an argument or an option value. */
export type CompletionKind = 'agent' | 'mount' | 'alias' | 'network' | 'web-pattern' | 'directory' | 'file';

export interface ArgSpec {
  /** Key in `args` of the handler, and the name in the help (in uppercase). */
  name: string;
  description?: string;
  /** Default: true. */
  required?: boolean;
  /** The argument takes all remaining values. It must be the last argument. */
  variadic?: boolean;
  complete?: CompletionKind | readonly string[];
}

export interface OptionSpec {
  /** Commander flags, for example "-r, --ro" or "-a, --as <alias>". */
  flags: string;
  description: string;
  /** The option can be given many times. Its value is an array. */
  repeatable?: boolean;
  complete?: CompletionKind | readonly string[];
}

export interface CommandContext {
  /** The library. It is made on the first call, so that help and completion do not need Docker. */
  toolkit(): Toolkit;
  readonly output: Output;
  readonly json: boolean;
  /** Print a result: JSON with --json, else the human text. */
  print(value: unknown, human: () => string): void;
}

export type ArgValues = Record<string, string | string[] | undefined>;
export type OptionValues = Record<string, unknown>;

export interface CommandSpec {
  /** Path of the command, for example ["net", "allow"]. */
  path: readonly string[];
  /** One line for the command list. */
  summary: string;
  /** More text for the help of the command. */
  description?: string;
  examples?: readonly string[];
  aliases?: readonly string[];
  hidden?: boolean;
  args?: readonly ArgSpec[];
  options?: readonly OptionSpec[];
  /** Give all arguments after the positional ones to the handler, without parsing (for "docker run" arguments). */
  passThrough?: boolean;
  /** Returns the exit code (default 0). */
  run(ctx: CommandContext, args: ArgValues, options: OptionValues): Promise<number | undefined>;
}

export interface GroupSpec {
  name: string;
  summary: string;
  aliases?: readonly string[];
}

export function defineCommand(spec: CommandSpec): CommandSpec {
  return spec;
}

/** The long option name ("--as <alias>" → "as"), and whether the option takes a value. */
export function parseFlags(flags: string): {
  short?: string;
  long: string;
  key: string;
  takesValue: boolean;
} {
  const short = /(^|[\s,])-([A-Za-z])\b/.exec(flags)?.[2];
  const long = /--([a-z][a-z0-9-]*)/.exec(flags)?.[1] ?? '';
  const key = long.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return { ...(short ? { short } : {}), long, key, takesValue: /[<[]/.test(flags) };
}

export function str(values: ArgValues, key: string): string {
  const v = values[key];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

export function optionalStr(values: ArgValues, key: string): string | undefined {
  const v = values[key];
  return Array.isArray(v) ? v[0] : v;
}

/** The value of an option that takes a string, or undefined. */
export function optionValue(opts: OptionValues, key: string): string | undefined {
  const v = opts[key];
  return typeof v === 'string' ? v : undefined;
}

export function list(values: ArgValues, key: string): string[] {
  const v = values[key];
  return Array.isArray(v) ? v : v === undefined ? [] : [v];
}
