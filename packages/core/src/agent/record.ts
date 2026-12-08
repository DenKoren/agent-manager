import type { MountSpec, PortGrant } from '@agent-manager/contract';
import type { ForwarderSpec } from '../components/forwarders.js';

/**
 * The commands of an agent. A command that is not set comes from the agent
 * type. "start" and "stop" run on this computer (sh -c), "acp" runs in the
 * workload. To add a command, add one entry here.
 */
export const COMMANDS = {
  start: {
    flag: '--start-command <cmd>',
    description: 'start the workload (sh -c on this computer)',
    fallback: 'start the existing container',
  },
  stop: {
    flag: '--stop-command <cmd>',
    description: 'stop the workload (sh -c on this computer)',
    fallback: 'docker stop',
  },
  acp: {
    flag: '--acp-command <cmd>',
    description: 'the ACP program in the workload, for bb and other editors',
    fallback: 'none',
  },
  user: {
    flag: '--user <user>',
    description: 'the user in the workload for "shell" and "acp"',
    fallback: 'the user of the image',
  },
} as const;

export type CommandKey = keyof typeof COMMANDS;
export type AgentCommands = Partial<Record<CommandKey, string>>;
export const COMMAND_KEYS = Object.keys(COMMANDS) as CommandKey[];

/**
 * The saved (wanted) state of one agent. "prepare" makes the runtime match it.
 * In memory all fields have a value: `loadRecord` gives the defaults to the
 * fields that an older file does not have. To add a field, add it here and in
 * `DEFAULTS`.
 */
export interface AgentRecord {
  version: 1;
  name: string;
  createdAt: string;
  /** Agent type (see "agent-types/"). */
  type: string;
  /** Group: the workloads of one group share an internal network. Empty: no group. */
  group: string;
  /**
   * How to find the workload containers: a name, or "label=KEY=VALUE,..." for
   * containers that another program makes. Empty: the container with the agent name.
   */
  container: string;
  mounts: MountSpec[];
  /**
   * Where the drop zone appears in the workload: the in-container mount root.
   * Empty: the default of the agent type ("defaultMountTarget"), else the
   * setting of this tool ("AGENT_MANAGER_MOUNT_TARGET"). A saved value wins:
   * the whole directory of this agent is mounted at this path.
   */
  mountTarget: string;
  ports: PortGrant[];
  web: string[];
  networks: string[];
  /**
   * Who controls the network of the workload: "managed" (this tool: an
   * internal network, a web proxy, port forwarders) or "external" (another
   * program, for example Hermes with its own egress proxy; only the mounts
   * are managed).
   */
  network: 'managed' | 'external';
  /** Internet mode of the web proxy. */
  internet: boolean;
  /** Options of the agent type (for example, the hermes-agent directory). */
  options: Record<string, string>;
  /** Commands that replace the commands of the agent type. */
  commands: AgentCommands;
}

const DEFAULTS: Omit<AgentRecord, 'name' | 'createdAt'> = {
  version: 1,
  type: 'custom',
  group: '',
  container: '',
  mounts: [],
  mountTarget: '',
  ports: [],
  web: [],
  networks: [],
  network: 'managed',
  internet: false,
  options: {},
  commands: {},
};

/** A record from a saved file (of any older version): the defaults, then the saved fields. */
export function loadRecord(saved: Partial<AgentRecord> & { name: string }): AgentRecord {
  return { ...structuredClone(DEFAULTS), createdAt: '', ...saved, version: 1 };
}

export const NETWORK_MODES = ['managed', 'external'] as const;

export function newRecord(name: string, now = new Date()): AgentRecord {
  return loadRecord({ name, createdAt: now.toISOString() });
}

/** The forwarder specs that the record wants: one for each alias. */
export function forwarderSpecs(record: AgentRecord): ForwarderSpec[] {
  const byAlias = new Map<string, ForwarderSpec>();
  for (const grant of record.ports) {
    const spec = byAlias.get(grant.alias) ?? { alias: grant.alias, rules: [], networks: [] };
    spec.rules.push({ port: grant.port, target: grant.target });
    for (const n of grant.networks) if (!spec.networks.includes(n)) spec.networks.push(n);
    byAlias.set(grant.alias, spec);
  }
  return [...byAlias.values()];
}

/**
 * The proxy configuration that the record wants. The aliases are also in the
 * allowlist and their ports are CONNECT ports, so that HTTP(S) clients that
 * use the proxy can reach ALIAS:PORT.
 */
export function proxyWanted(record: AgentRecord): { patterns: string[]; ports: number[]; internet: boolean } {
  const patterns = [...record.web];
  for (const g of record.ports) if (!patterns.includes(g.alias)) patterns.push(g.alias);
  const ports = [...new Set(record.ports.map((g) => g.port))].sort((a, b) => a - b);
  return { patterns, ports, internet: record.internet };
}
