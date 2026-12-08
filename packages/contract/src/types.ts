/** State of the workload (the process or container) of an agent. */
export type WorkloadState = 'running' | 'stopped' | 'missing';

/** A host directory that is attached to an agent. */
export interface MountSpec {
  /** Name of the mount. The directory appears at `<mount root>/<name>` in the workload. */
  name: string;
  /** Absolute path of the directory on the host. */
  hostPath: string;
  /** If true, the workload can read the directory but cannot write it. */
  readOnly: boolean;
  /** If true, the directory also appears at `hostPath` in the workload (the same path as on the host). */
  samePath?: boolean;
}

export interface MountInfo extends MountSpec {
  agent: string;
  /** True if the mount is attached now. False if it is saved but not attached (for example, after a host restart). */
  active: boolean;
}

/**
 * Where the drop zone of an agent appears in its workload: the in-container
 * mount root. Mount `<name>` is at `<root>/<name>`.
 */
export interface MountTargetInfo {
  agent: string;
  /** The saved path. Empty: the default of the agent type, else the default of the tool. */
  root: string;
  /** The path in the workload now: the saved path, or the default. */
  effective: string;
  /**
   * True if a workload of the agent runs and mounts the drop zone at another
   * path (it started before the change). It keeps the path it started with;
   * a new workload uses the new path.
   */
  restart: boolean;
}

/** A TCP service. The host "localhost" is the host computer of the sandbox. */
export interface PortTarget {
  host: string;
  port: number;
}

/** Access of an agent to one TCP port. The workload connects to `alias:port`. */
export interface PortGrant {
  alias: string;
  port: number;
  target: PortTarget;
  /** Extra networks that are necessary to reach the target. */
  networks: string[];
}

export interface PortGrantInfo extends PortGrant {
  /** True if the grant works now. */
  active: boolean;
}

export interface NetworkAccess {
  agent: string;
  ports: PortGrantInfo[];
  /** Domain patterns that the agent can reach through its web proxy. */
  web: string[];
  /** True if the web proxy works now, so that the allowlist is in effect. */
  webActive: boolean;
  /** True in internet mode: all public web domains, but not the host computer or private networks. */
  internet: boolean;
  /** Full networks that the workload is connected to (other than its sandbox network). */
  networks: string[];
  /** True if another program controls the network of the workload; the other fields are empty. */
  external?: boolean;
}

export interface AgentInfo {
  name: string;
  /** The group of the agent. The workloads of one group can reach each other. */
  group?: string;
  createdAt: string;
  workload: WorkloadState;
  mounts: number;
  ports: number;
  web: number;
  networks: number;
}

/** A saved item that could not be restored. */
export interface RestoreIssue {
  kind: 'mount' | 'port' | 'web' | 'network' | 'environment';
  item: string;
  message: string;
}

export interface PrepareResult {
  agent: AgentInfo;
  /** True if the agent did not exist before. */
  created: boolean;
  issues: RestoreIssue[];
  /** What the tool changed outside of the sandbox (for example, a configuration file). */
  notes?: string[];
}

export interface ConnectResult {
  network: string;
  /** False if the network has access to the internet. */
  internal: boolean;
}
