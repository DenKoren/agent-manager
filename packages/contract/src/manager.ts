import type {
  AgentInfo,
  ConnectResult,
  MountInfo,
  MountTargetInfo,
  NetworkAccess,
  PortGrant,
  PortTarget,
  PrepareResult,
} from './types.js';

/**
 * The agent manager.
 *
 * An agent is a named sandbox for one workload. At the start, the workload has
 * no access to host directories, host services or the internet. The manager
 * grants and removes access while the workload runs. A change has an immediate
 * effect, and the workload does not restart.
 *
 * Agents can belong to a group. The workloads of one group can reach each
 * other; the workloads of different groups (or with no group) cannot. A group
 * does not share access: each agent keeps its own grants.
 *
 * The manager saves all access of each agent. After a host restart,
 * `prepareAgent` restores the saved access.
 *
 * All methods take one object argument, so that a user interface can call
 * them with named values. Errors are `SandboxError` objects with a code from
 * `SandboxErrorCode`.
 */
export interface SandboxManager {
  /** Make a new agent with no access. Fails with AGENT_EXISTS if the name is used. */
  createAgent(input: { name: string; group?: string }): Promise<PrepareResult>;

  /**
   * Make the agent ready for its workload. If the agent exists, restore all of
   * its saved access. If it does not exist, make it (as `createAgent`).
   * You can call it many times.
   */
  prepareAgent(input: { name: string; group?: string }): Promise<PrepareResult>;

  listAgents(): Promise<AgentInfo[]>;

  /** Fails with AGENT_NOT_FOUND. */
  getAgent(input: { name: string }): Promise<AgentInfo>;

  /**
   * Remove the agent and all of its access. Fails with AGENT_IN_USE while the
   * workload exists, unless `force` is true: then the workload is removed too.
   * Files in host directories are not deleted.
   */
  deleteAgent(input: { name: string; force?: boolean }): Promise<void>;

  /**
   * Attach a host directory. The default name is the last part of `hostPath`.
   * With `samePath`, the directory also appears at `hostPath` in the workload,
   * so that the workload can use the same absolute paths as the host.
   * Fails with MOUNT_EXISTS, INVALID_ARGUMENT (the path is not a directory),
   * AGENT_NOT_FOUND or WORKLOAD_STALE.
   */
  addMount(input: {
    agent: string;
    hostPath: string;
    name?: string;
    readOnly?: boolean;
    samePath?: boolean;
  }): Promise<MountInfo>;

  /** Detach a directory. Fails with MOUNT_NOT_FOUND. `force` detaches a busy directory. */
  removeMount(input: { agent: string; name: string; force?: boolean }): Promise<void>;

  listMounts(input: { agent: string }): Promise<MountInfo[]>;

  /**
   * Set the in-container mount root of the agent: the path in the workload
   * where the drop zone appears, so that mount `<name>` is at `<root>/<name>`.
   * An empty `root` removes the saved path, so the default of the agent type
   * (else the default of the tool) applies again.
   *
   * The path is saved. A workload that exists keeps the path it started with;
   * a new workload uses the new path. `restart` tells whether a running
   * workload still mounts the drop zone at another path. Fails with
   * AGENT_NOT_FOUND or INVALID_ARGUMENT (not an absolute path, a "." or ".."
   * part, or a directory that the workload needs).
   */
  setMountTarget(input: { agent: string; root: string }): Promise<MountTargetInfo>;

  /**
   * Grant access to one TCP port. The workload connects to `alias:port`.
   * Defaults: alias "host" for a service on the host computer ("localhost"),
   * else the first part of the target host; port is the target port.
   * Fails with GRANT_CONFLICT or INVALID_ARGUMENT.
   */
  allowPort(input: {
    agent: string;
    target: PortTarget;
    alias?: string;
    port?: number;
    networks?: string[];
  }): Promise<PortGrant>;

  /** Remove a port grant. Without `port`, remove all ports of the alias. Fails with GRANT_NOT_FOUND. */
  denyPort(input: { agent: string; alias: string; port?: number }): Promise<void>;

  /** Add domain patterns to the web allowlist. Returns the new allowlist. */
  allowWeb(input: { agent: string; patterns: string[] }): Promise<string[]>;

  /** Remove domain patterns from the web allowlist. Returns the new allowlist. */
  denyWeb(input: { agent: string; patterns: string[] }): Promise<string[]>;

  /**
   * Turn internet mode on or off. In internet mode, the workload can reach all
   * public web domains, but not services on the host computer or in private
   * networks (except through port grants). Off: only the allowlist.
   */
  setInternet(input: { agent: string; enabled: boolean }): Promise<NetworkAccess>;

  /**
   * Connect the workload to a full network: it can then reach all services on
   * it. Fails with NETWORK_NOT_FOUND or WORKLOAD_MISSING.
   */
  connectNetwork(input: { agent: string; network: string }): Promise<ConnectResult>;

  disconnectNetwork(input: { agent: string; network: string }): Promise<void>;

  getNetworkAccess(input: { agent: string }): Promise<NetworkAccess>;
}
