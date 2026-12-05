import type { SandboxManager } from './manager.js';

/**
 * Observes an agent from inside its workload. The oracle uses it to check what
 * the workload can and cannot do. All methods report the result; they do not
 * throw when access is refused.
 */
export interface AgentProbe {
  /** Path in the workload where mount `<name>` appears: `${mountRoot}/<name>`. */
  readonly mountRoot: string;
  /** Contents of the file, or null if the workload cannot read it. */
  readFile(path: string): Promise<string | null>;
  /** True if the workload could write the file. */
  writeFile(path: string, content: string): Promise<boolean>;
  /** Connect to a TCP service and read its reply. Null if the workload cannot connect. */
  tcpRequest(host: string, port: number): Promise<string | null>;
  /** True if the workload can reach `https://<domain>/` through its usual web access. */
  webReachable(domain: string): Promise<boolean>;
  /** Fetch an http URL through the usual web access of the workload. The body, or null if refused. */
  httpGet(url: string): Promise<string | null>;
}

/**
 * The environment in which the oracle checks an implementation of
 * `SandboxManager`. An implementation package gives one harness for its real
 * backend. The contract package gives one for an in-memory stub.
 */
export interface OracleHarness {
  readonly manager: SandboxManager;

  /** A unique agent name for one test. */
  agentName(label: string): string;

  /** Make a directory on the host with these files. Returns its absolute path. */
  makeHostDir(files: Record<string, string>): Promise<string>;

  /** Contents of a host file, or null if it does not exist. */
  readHostFile(path: string): Promise<string | null>;

  /** Delete a host directory that `makeHostDir` made. */
  removeHostDir(path: string): Promise<void>;

  /** Start a TCP service on the host computer ("localhost"). It sends `reply` to each client. */
  startHostService(reply: string): Promise<{ port: number }>;

  /** Start the workload of a prepared agent. */
  startWorkload(agent: string): Promise<AgentProbe>;

  /**
   * Start a TCP service in the running workload of an agent. It sends `reply`
   * to each client. Returns the address at which other workloads of the same
   * group can reach it. Undefined: skip the group checks.
   */
  startWorkloadService?(agent: string, reply: string): Promise<{ host: string; port: number }>;

  /** Stop the workload of an agent. Saved access stays. */
  stopWorkload(agent: string): Promise<void>;

  /** Remove the workload of an agent, so that the agent can be deleted. */
  removeWorkload(agent: string): Promise<void>;

  /**
   * Simulate a host restart. All runtime state that is not saved is lost,
   * and all workloads stop.
   */
  restartHost(): Promise<void>;

  /**
   * A web server on the host computer for the internet-mode checks, and the
   * names that could reach the host from the sandbox. Undefined: skip them.
   */
  readonly hostWeb?: {
    /** Start an HTTP server on the host that answers every request with `body`. */
    start(body: string): Promise<{ port: number }>;
    readonly names: readonly string[];
  };

  /** Two domains for the web checks, or undefined to skip them. */
  readonly web?: { allowed: string; denied: string };

  /** Named networks for the network checks, or undefined to skip them. */
  readonly networks?: {
    /** Make a network. Returns its name. */
    create(): Promise<string>;
    /** Start a TCP service on the network. It sends `reply` to each client. */
    startService(network: string, reply: string): Promise<{ host: string; port: number }>;
  };

  /** Remove all that the harness made. */
  dispose(): Promise<void>;
}
