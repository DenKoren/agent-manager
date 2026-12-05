import type { AgentRecord } from '../components/state-store.js';
import type { Context } from '../context.js';

export interface StartResult {
  exitCode: number;
  /** Output of the start command. Empty when it ran in the terminal. */
  output: string;
}

export interface TypeOption {
  description: string;
  /** The option must have a value (given now or saved before). */
  required?: boolean;
}

/**
 * A kind of agent: how its workload is started, stopped and removed. Each
 * type is one file in "agent-types/" and is registered in "agent-types/index.ts".
 */
export interface AgentTypeDefinition {
  type: string;
  summary: string;
  /** Options of the type, by key (for example, "path"). */
  options: Record<string, TypeOption>;
  /**
   * The ACP (Agent Client Protocol) program of the agent, if it has one.
   * Editors such as bb start it and talk to it over its standard input and output.
   */
  acp?: { command: string[]; user?: string };
  /** Internet mode of a new agent of this type. */
  internetByDefault: boolean;
  /**
   * Check the options and complete them (resolve paths, add defaults).
   * `options` are the saved options with the new options on top.
   */
  normalize(name: string, options: Record<string, string>): Promise<Record<string, string>>;
  /** Start the workload. The agent is prepared. */
  start(ctx: Context, record: AgentRecord, io: { interactive: boolean }): Promise<StartResult>;
  /** Stop the workload. Its access stays saved. */
  stop(ctx: Context, record: AgentRecord): Promise<void>;
  /** Remove the workload and the files of the type (not the user data). */
  remove(ctx: Context, record: AgentRecord): Promise<void>;
}

export function defineAgentType(type: AgentTypeDefinition): AgentTypeDefinition {
  return type;
}
