import { agentTypeNames, agentTypes } from '@agent-manager/core';
import type { ArgSpec, OptionSpec, OptionValues } from '../spec.js';

/** The TYPE argument of "agents create". */
export const typeArg: ArgSpec = {
  name: 'type',
  description: `agent type: ${agentTypeNames.join(', ')}`,
  complete: agentTypeNames,
};

export const nameOption: OptionSpec = {
  flags: '-n, --name <name>',
  description: 'agent name (default: the type)',
};

export const typeOption: OptionSpec = {
  flags: '-t, --type <type>',
  description: `agent type, to make a new agent: ${agentTypeNames.join(', ')}`,
  complete: agentTypeNames,
};

/** Options for a new agent and options of the agent types. */
export const agentOptions: OptionSpec[] = [
  { flags: '-g, --group <group>', description: 'group: the workloads of one group can reach each other' },
  {
    flags: '-p, --path <dir>',
    description: 'hermes: the hermes-agent repository (saved)',
    complete: 'directory',
  },
  { flags: '-d, --data <dir>', description: 'hermes: the data directory (saved)', complete: 'directory' },
];

/** The type options from the command line: only the options that the type knows. */
export function typeOptionValues(type: string | undefined, opts: OptionValues): Record<string, string> {
  const known = type ? Object.keys(agentTypes[type]?.options ?? {}) : ['path', 'data'];
  const values: Record<string, string> = {};
  for (const key of known) if (typeof opts[key] === 'string') values[key] = opts[key] as string;
  return values;
}

export function str(opts: OptionValues, key: string): string | undefined {
  return typeof opts[key] === 'string' ? (opts[key] as string) : undefined;
}

/** A text that lists the types for the help. */
export function typeHelp(): string {
  return agentTypeNames.map((t) => `  ${t.padEnd(8)} ${agentTypes[t]?.summary ?? ''}`).join('\n');
}
