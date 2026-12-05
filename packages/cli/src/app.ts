import { isSandboxError, SandboxErrorCode } from '@agent-manager/contract';
import { createToolkit, type Toolkit } from '@agent-manager/core';
import { Command, CommanderError, Option } from 'commander';
import { commands as defaultCommands, groups as defaultGroups } from './commands/index.js';
import { type CompletionSource, complete, renderCompletion } from './completion/engine.js';
import { type Output, paint, processOutput } from './output.js';
import { type ArgValues, type CommandContext, type CommandSpec, type GroupSpec, parseFlags } from './spec.js';
import { VERSION } from './version.js';

export interface AppOptions {
  output?: Output;
  /** Makes the library. Default: the real toolkit. Tests give a fake. */
  toolkit?: () => Toolkit;
  commands?: readonly CommandSpec[];
  groups?: readonly GroupSpec[];
  programName?: string;
}

function collect(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

/** Map the command specs to Commander commands. */
export function buildProgram(
  commands: readonly CommandSpec[],
  groups: readonly GroupSpec[],
  makeContext: (json: boolean) => CommandContext,
  output: Output,
  programName: string,
  onExit: (code: number) => void,
): Command {
  const program = new Command(programName)
    .description('Agent manager: give a sandboxed workload access to directories and services while it runs.')
    .version(VERSION)
    .option('--json', 'print results as JSON')
    .option('--no-color', 'do not use colors')
    .enablePositionalOptions()
    .showHelpAfterError()
    .configureOutput({ writeOut: (t) => output.stdout(t), writeErr: (t) => output.stderr(t) })
    .exitOverride();

  const groupCommands = new Map<string, Command>();
  for (const g of groups) {
    const cmd = program.command(g.name).description(g.summary).exitOverride();
    for (const alias of g.aliases ?? []) cmd.alias(alias);
    groupCommands.set(g.name, cmd);
  }

  for (const spec of commands) {
    const parentName = spec.path.length > 1 ? spec.path[0] : undefined;
    const parent = parentName ? groupCommands.get(parentName) : program;
    if (!parent) throw new Error(`no group '${parentName}' for command '${spec.path.join(' ')}'`);
    const cmd = parent
      .command(spec.path.at(-1) ?? '', { hidden: spec.hidden ?? false })
      .summary(spec.summary)
      .description(spec.summary + (spec.description ? `\n\n${spec.description}` : ''))
      .exitOverride();
    for (const alias of spec.aliases ?? []) cmd.alias(alias);
    for (const arg of spec.args ?? []) {
      const label = arg.name.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase() + (arg.variadic ? '...' : '');
      cmd.argument(arg.required === false ? `[${label}]` : `<${label}>`, arg.description ?? '');
    }
    for (const o of spec.options ?? []) {
      const option = new Option(o.flags, o.description);
      if (o.repeatable) option.argParser(collect);
      cmd.addOption(option);
    }
    if (spec.passThrough) cmd.passThroughOptions().allowUnknownOption();
    if (spec.examples?.length) {
      cmd.addHelpText('after', `\nExamples:\n${spec.examples.map((e) => `  ${e}`).join('\n')}`);
    }
    cmd.action(async (...params: unknown[]) => {
      const values: ArgValues = {};
      (spec.args ?? []).forEach((arg, index) => {
        values[arg.name] = params[index] as string | string[] | undefined;
      });
      const opts = params[(spec.args ?? []).length] as Record<string, unknown>;
      const globals = program.opts<{ json?: boolean }>();
      const code = await spec.run(makeContext(globals.json === true), values, opts ?? {});
      onExit(code ?? 0);
    });
  }
  return program;
}

function completionSource(toolkit: () => Toolkit): CompletionSource {
  return {
    agents: async () => (await toolkit().listAgents()).map((a) => a.name),
    mounts: async (agent) => (await toolkit().listMounts({ agent })).map((m) => m.name),
    aliases: async (agent) => {
      const access = await toolkit().getNetworkAccess({ agent });
      const aliases = [...new Set(access.ports.map((p) => p.alias))];
      return [...aliases, ...access.ports.map((p) => `${p.alias}:${p.port}`)];
    },
    networks: async () => (await toolkit().listNetworks()).map((n) => n.name),
    webPatterns: async (agent) => (await toolkit().getNetworkAccess({ agent })).web,
  };
}

function exitCodeFor(error: unknown): number {
  return isSandboxError(error, SandboxErrorCode.InvalidArgument) ? 2 : 1;
}

const GLOBAL_FLAGS = ['--json', '--no-color'];

/**
 * Move the global flags to the start, so that they work in any position
 * ("agent-manager net ls --json NAME"). The arguments after the agent of a
 * pass-through command ("run") go to docker without change.
 */
export function hoistGlobalFlags(argv: readonly string[], commands: readonly CommandSpec[]): string[] {
  const passThrough = new Set(
    commands.filter((c) => c.passThrough && c.path.length === 1).map((c) => c.path[0]),
  );
  let limit = argv.length;
  const words = argv.map((a, i) => [a, i] as const).filter(([a]) => !a.startsWith('-'));
  const first = words[0];
  if (first && passThrough.has(first[0])) limit = (words[1]?.[1] ?? argv.length - 1) + 1;
  const flags = argv.filter((a, i) => i < limit && GLOBAL_FLAGS.includes(a));
  const rest = argv.filter((a, i) => !(i < limit && GLOBAL_FLAGS.includes(a)));
  return [...new Set(flags), ...rest];
}

/** Run the CLI with these arguments (without "node" and the script). Returns the exit code. */
export async function runCli(rawArgv: readonly string[], options: AppOptions = {}): Promise<number> {
  const argv =
    rawArgv[0] === '__complete'
      ? [...rawArgv]
      : hoistGlobalFlags(rawArgv, options.commands ?? defaultCommands);
  const commands = options.commands ?? defaultCommands;
  const groups = options.groups ?? defaultGroups;
  const programName = options.programName ?? 'agent-manager';
  let toolkitInstance: Toolkit | undefined;
  const toolkit = () => {
    toolkitInstance ??= (options.toolkit ?? (() => createToolkit()))();
    return toolkitInstance;
  };
  const noColor = argv.includes('--no-color');
  const base = options.output ?? processOutput();
  const output: Output = noColor ? { ...base, color: false } : base;

  if (argv[0] === '__complete') {
    const words = argv[1] === '--' ? argv.slice(2) : argv.slice(1);
    const result = await complete(commands, groups, words.length ? words : [''], completionSource(toolkit));
    output.stdout(renderCompletion(result));
    return 0;
  }

  let exitCode = 0;
  const makeContext = (json: boolean): CommandContext => ({
    toolkit,
    output,
    json,
    print(value, human) {
      output.stdout(json ? `${JSON.stringify(value, null, 2)}\n` : `${human()}\n`);
    },
  });
  const program = buildProgram(commands, groups, makeContext, output, programName, (code) => {
    exitCode = code;
  });

  try {
    await program.parseAsync([...argv], { from: 'user' });
    return exitCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (['commander.helpDisplayed', 'commander.version', 'commander.help'].includes(error.code)) return 0;
      return error.code === 'commander.executeSubCommandAsync' ? 1 : 2;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (argv.includes('--json')) {
      const code = isSandboxError(error) ? error.code : 'INTERNAL';
      output.stderr(`${JSON.stringify({ error: { code, message } })}\n`);
    } else {
      output.stderr(`${paint(output, 'red', 'error:')} ${message}\n`);
    }
    return exitCodeFor(error);
  }
}

/** Option keys of a spec (for tests). */
export function optionKeys(spec: CommandSpec): string[] {
  return (spec.options ?? []).map((o) => parseFlags(o.flags).key);
}
