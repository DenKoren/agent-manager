import { type AgentSpec, agentTypeNames, agentTypes, COMMAND_KEYS, COMMANDS } from '@agent-manager/core';
import { type ArgSpec, type OptionSpec, type OptionValues, optionValue, parseFlags } from '../spec.js';

// The command line options that set the fields of an agent. They come from
// the agent types and the command table, so a new type option or command
// needs no change here.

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

/** Options for plain text fields of the agent record. */
const fieldOptions = {
  group: {
    flags: '-g, --group <group>',
    description: 'group: the workloads of one group can reach each other (saved)',
  },
  container: {
    flags: '--container-selector <selector>',
    description:
      'how to find the workload containers: a name, or "label=KEY=VALUE,..." for containers that another ' +
      'program makes (saved; default: the agent name)',
  },
  network: {
    flags: '--network <mode>',
    description:
      'who controls the network: "managed" (this tool) or "external" (another program, for example Hermes; ' +
      'only the mounts are managed) (saved; default: managed)',
    complete: ['managed', 'external'],
  },
} satisfies Record<string, OptionSpec>;

/** The options of all types. An option key that more than one type has is one option. */
function typeOptions(): OptionSpec[] {
  const byFlag = new Map<string, OptionSpec>();
  for (const type of Object.values(agentTypes)) {
    for (const option of Object.values(type.options ?? {})) {
      const text = `${type.type}: ${option.description}`;
      const known = byFlag.get(option.flag);
      byFlag.set(option.flag, {
        flags: option.flag,
        description: known ? `${known.description}; ${text}` : text,
        ...(option.complete ? { complete: option.complete } : {}),
      });
    }
  }
  return [...byFlag.values()].map((o) => ({ ...o, description: `${o.description} (saved)` }));
}

const commandOptions: OptionSpec[] = COMMAND_KEYS.map((key) => ({
  flags: COMMANDS[key].flag,
  description: `${COMMANDS[key].description} (saved; default: ${COMMANDS[key].fallback})`,
}));

/** All options that set the fields of an agent: group, type options and commands. */
export const agentOptions: OptionSpec[] = [
  ...Object.values(fieldOptions),
  ...typeOptions(),
  ...commandOptions,
];

/** The flag of the configuration step of a type (hermes-desktop: the Hermes configuration). */
export const configureOption: OptionSpec = {
  flags: '--configure',
  description:
    'also change the configuration of the other program (hermes-desktop: add the zone mount to Hermes)',
};

/** The agent spec from the command line: only the fields that were given. */
export function specFromOptions(
  name: string,
  opts: OptionValues,
  type?: string,
): AgentSpec & { configure?: boolean } {
  const value = (flags: string) => optionValue(opts, parseFlags(flags).key);
  // All given type options: the library refuses the options that the type of the agent does not have.
  const options: Record<string, string> = {};
  for (const t of Object.values(agentTypes)) {
    for (const [key, option] of Object.entries(t.options ?? {})) {
      const v = value(option.flag);
      if (v !== undefined) options[key] = v;
    }
  }
  const commands: AgentSpec['commands'] = {};
  for (const key of COMMAND_KEYS) {
    const v = value(COMMANDS[key].flag);
    if (v !== undefined) commands[key] = v;
  }
  const fields: Partial<Record<keyof typeof fieldOptions, string>> = {};
  for (const [key, option] of Object.entries(fieldOptions)) {
    const v = value(option.flags);
    if (v !== undefined) fields[key as keyof typeof fieldOptions] = v;
  }
  return {
    name,
    ...(opts.configure === true ? { configure: true } : {}),
    ...(type ? { type } : {}),
    // The library checks the values (for example, the network mode).
    ...(fields as Partial<Pick<AgentSpec, keyof typeof fieldOptions>>),
    ...(Object.keys(options).length > 0 ? { options } : {}),
    ...(Object.keys(commands).length > 0 ? { commands } : {}),
  };
}

export const COMMANDS_HELP =
  'The start and stop commands run with sh on this computer. They get the names of the sandbox in ' +
  'AGM_AGENT, AGM_CONTAINER, AGM_NETWORK, AGM_GROUP_NETWORK, AGM_DROP_ZONE, AGM_MOUNT_TARGET, AGM_PROXY ' +
  'and AGM_DOCKER_RUN_ARGS (the "docker run" flags, quoted for sh). The start command must make or start ' +
  'the container with the name of the agent. An empty value ("") removes a saved command, so the command ' +
  'of the type applies again.';

/** A text that lists the types for the help. */
export function typeHelp(): string {
  return agentTypeNames.map((t) => `  ${t.padEnd(8)} ${agentTypes[t]?.summary ?? ''}`).join('\n');
}
