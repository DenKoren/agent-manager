import type { AgentCommands, AgentRecord } from '../agent/record.js';
import type { Context } from '../context.js';

export interface TypeOption {
  description: string;
  /** The command line flag, for example "-p, --path <dir>". Its long name is the option key. */
  flag: string;
  /** Completion of the value. */
  complete?: 'directory' | 'file';
}

/**
 * A preset for an agent. All agents have the same features (commands, mounts,
 * network access); a type gives only what its agent needs in addition:
 * default record fields, default commands, its options, and steps that
 * prepare and remove its files. Each type is one file in "agent-types/" and is
 * registered in "agent-types/index.ts".
 */
export interface AgentTypeDefinition {
  type: string;
  summary: string;
  /** Options of the type, by key (for example, "path"). They are saved in the record. */
  options?: Record<string, TypeOption>;
  /** Fields of a new agent of this type (for example, internet mode). */
  defaults?: Partial<Pick<AgentRecord, 'internet' | 'web' | 'network' | 'container'>>;
  /**
   * The default in-container mount root of agents of this type: where the drop
   * zone appears in the workload when the agent has no saved value. Empty or
   * not set: the setting of this tool (AGENT_MANAGER_MOUNT_TARGET, /mnt/dyn).
   * It is made at each use, so a new version of the type applies to saved agents.
   */
  defaultMountTarget?: string;
  /**
   * Check the options and complete them (resolve paths, add defaults).
   * `options` are the saved options with the new options on top.
   */
  normalize?(name: string, options: Record<string, string>): Promise<Record<string, string>>;
  /**
   * The default commands. The commands in the record replace them. They are
   * made at each use, so a new version of the type applies to saved agents.
   */
  commands?(ctx: Context, record: AgentRecord): AgentCommands;
  /**
   * The default container selector (see the record field "container"), made
   * from the options. The record field replaces it.
   */
  container?(record: AgentRecord): string;
  /**
   * Change the configuration of another program so that it uses the sandbox
   * (for example, add the drop zone mount to the Hermes configuration). It
   * runs only when the user asks for it (--configure). Returns what it did.
   */
  configure?(ctx: Context, record: AgentRecord): Promise<string[]>;
  /** Prepare the files that the start command uses. It runs before each start. */
  prepare?(ctx: Context, record: AgentRecord): Promise<void>;
  /** Remove the files of the type (not the user data) when the agent is deleted. */
  cleanup?(ctx: Context, record: AgentRecord): Promise<void>;
}

export function defineAgentType(type: AgentTypeDefinition): AgentTypeDefinition {
  return type;
}
