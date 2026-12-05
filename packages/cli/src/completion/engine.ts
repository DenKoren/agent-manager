import {
  type CommandSpec,
  type CompletionKind,
  type GroupSpec,
  type OptionSpec,
  parseFlags,
} from '../spec.js';

export interface Candidate {
  value: string;
  description?: string;
}

/** What the shell does: show the candidates, or complete files or directories itself. */
export type Directive = 'none' | 'files' | 'directories';

export interface CompletionResult {
  candidates: Candidate[];
  directive: Directive;
}

/** Dynamic values for the completion. Errors give no candidates. */
export interface CompletionSource {
  agents(): Promise<string[]>;
  mounts(agent: string): Promise<string[]>;
  aliases(agent: string): Promise<string[]>;
  networks(): Promise<string[]>;
  webPatterns(agent: string): Promise<string[]>;
}

export const GLOBAL_OPTIONS: Candidate[] = [
  { value: '--json', description: 'print results as JSON' },
  { value: '--no-color', description: 'do not use colors' },
  { value: '--help', description: 'show help' },
  { value: '--version', description: 'show the version' },
];

interface Node {
  name: string;
  summary: string;
  aliases?: readonly string[];
  command?: CommandSpec;
  children: Node[];
}

function tree(commands: readonly CommandSpec[], groups: readonly GroupSpec[]): Node {
  const root: Node = { name: '', summary: '', children: [] };
  for (const g of groups) {
    root.children.push({
      name: g.name,
      summary: g.summary,
      children: [],
      ...(g.aliases ? { aliases: g.aliases } : {}),
    });
  }
  for (const c of commands) {
    if (c.hidden) continue;
    let parent = root;
    for (const part of c.path.slice(0, -1)) {
      const next = parent.children.find((n) => n.name === part);
      if (!next) throw new Error(`no group '${part}' for command '${c.path.join(' ')}'`);
      parent = next;
    }
    parent.children.push({ name: c.path.at(-1) ?? '', summary: c.summary, command: c, children: [] });
  }
  return root;
}

function matchChild(node: Node, token: string): Node | undefined {
  return node.children.find(
    (n) => n.name === token || n.aliases?.includes(token) || n.command?.aliases?.includes(token),
  );
}

function findOption(options: readonly OptionSpec[], token: string): OptionSpec | undefined {
  const flag = token.split('=')[0] ?? '';
  return options.find((o) => {
    const f = parseFlags(o.flags);
    return flag === `--${f.long}` || (f.short !== undefined && flag === `-${f.short}`);
  });
}

async function byKind(
  kind: CompletionKind | readonly string[] | undefined,
  positional: string[],
  source: CompletionSource,
): Promise<CompletionResult> {
  if (kind === undefined) return { candidates: [], directive: 'none' };
  if (typeof kind !== 'string') return { candidates: kind.map((value) => ({ value })), directive: 'none' };
  const agent = positional[0] ?? '';
  const values = async (fn: () => Promise<string[]>): Promise<CompletionResult> => {
    try {
      return { candidates: (await fn()).map((value) => ({ value })), directive: 'none' };
    } catch {
      return { candidates: [], directive: 'none' };
    }
  };
  switch (kind) {
    case 'directory':
      return { candidates: [], directive: 'directories' };
    case 'file':
      return { candidates: [], directive: 'files' };
    case 'agent':
      return values(() => source.agents());
    case 'network':
      return values(() => source.networks());
    case 'mount':
      return values(() => source.mounts(agent));
    case 'alias':
      return values(() => source.aliases(agent));
    case 'web-pattern':
      return values(() => source.webPatterns(agent));
  }
}

/**
 * Complete a command line. `words` are the words after the program name; the
 * last word is the word under the cursor (it can be empty).
 */
export async function complete(
  commands: readonly CommandSpec[],
  groups: readonly GroupSpec[],
  words: readonly string[],
  source: CompletionSource,
): Promise<CompletionResult> {
  const current = words.at(-1) ?? '';
  const tokens = words.slice(0, -1);
  const filter = (r: CompletionResult): CompletionResult => ({
    ...r,
    candidates: r.candidates.filter((c) => c.value.startsWith(current)),
  });

  // Find the group or command.
  let node = tree(commands, groups);
  let i = 0;
  let command: CommandSpec | undefined;
  for (; i < tokens.length; i++) {
    const token = tokens[i] ?? '';
    if (token.startsWith('-')) continue;
    const child = matchChild(node, token);
    if (!child) return { candidates: [], directive: 'none' };
    if (child.command) {
      command = child.command;
      i++;
      break;
    }
    node = child;
  }

  if (!command) {
    if (current.startsWith('-')) return filter({ candidates: GLOBAL_OPTIONS, directive: 'none' });
    return filter({
      candidates: node.children.map((n) => ({ value: n.name, description: n.summary })),
      directive: 'none',
    });
  }

  // Parse the arguments of the command.
  const options = command.options ?? [];
  const positional: string[] = [];
  let expecting: OptionSpec | undefined;
  let afterDashes = false;
  for (; i < tokens.length; i++) {
    const token = tokens[i] ?? '';
    if (expecting) {
      expecting = undefined;
      continue;
    }
    if (command.passThrough && positional.length >= 1) return { candidates: [], directive: 'files' };
    if (token === '--' && !afterDashes) {
      afterDashes = true;
      continue;
    }
    if (token.startsWith('-') && !afterDashes) {
      const option = findOption(options, token);
      if (option && parseFlags(option.flags).takesValue && !token.includes('=')) expecting = option;
      continue;
    }
    positional.push(token);
  }

  if (expecting) return filter(await byKind(expecting.complete, positional, source));
  if (command.passThrough && positional.length >= 1) return { candidates: [], directive: 'files' };
  if (current.startsWith('-') && !afterDashes) {
    const candidates = options.map((o) => ({
      value: `--${parseFlags(o.flags).long}`,
      description: o.description,
    }));
    candidates.push({ value: '--help', description: 'show help' });
    return filter({ candidates, directive: 'none' });
  }
  const args = command.args ?? [];
  const last = args.at(-1);
  const arg = args[positional.length] ?? (last?.variadic ? last : undefined);
  return filter(await byKind(arg?.complete, positional, source));
}

/** The text that "__complete" prints: one "value TAB description" line for each candidate, then ":directive". */
export function renderCompletion(result: CompletionResult): string {
  const lines = result.candidates.map((c) => (c.description ? `${c.value}\t${c.description}` : c.value));
  lines.push(`:${result.directive}`);
  return `${lines.join('\n')}\n`;
}
