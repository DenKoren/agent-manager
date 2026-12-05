/**
 * Error codes of the agent manager. Each operation tells which codes it can
 * give. A user interface can use the code to select a message or an action.
 */
export const SandboxErrorCode = {
  /** An argument is not correct (name, path, port, pattern and so on). */
  InvalidArgument: 'INVALID_ARGUMENT',
  /** An agent with this name exists already. */
  AgentExists: 'AGENT_EXISTS',
  /** There is no agent with this name. */
  AgentNotFound: 'AGENT_NOT_FOUND',
  /** The agent cannot be deleted, because its workload exists. */
  AgentInUse: 'AGENT_IN_USE',
  /** The agent has a mount with this name already. */
  MountExists: 'MOUNT_EXISTS',
  /** The agent has no mount with this name. */
  MountNotFound: 'MOUNT_NOT_FOUND',
  /** The new grant collides with an existing grant or name. */
  GrantConflict: 'GRANT_CONFLICT',
  /** The agent has no such grant. */
  GrantNotFound: 'GRANT_NOT_FOUND',
  /** The network does not exist. */
  NetworkNotFound: 'NETWORK_NOT_FOUND',
  /** The operation needs the workload of the agent, but the workload does not exist. */
  WorkloadMissing: 'WORKLOAD_MISSING',
  /** The operation needs a running workload, but the workload is stopped. */
  WorkloadNotRunning: 'WORKLOAD_NOT_RUNNING',
  /** The workload started before the agent environment, so it does not see it. Restart the workload. */
  WorkloadStale: 'WORKLOAD_STALE',
  /** The workload is not set up for the sandbox (for example, it does not mount the drop zone). */
  WorkloadMisconfigured: 'WORKLOAD_MISCONFIGURED',
  /** The backend (for example, Docker) does not respond. */
  BackendUnavailable: 'BACKEND_UNAVAILABLE',
  /** The backend refused or failed an operation. */
  BackendFailure: 'BACKEND_FAILURE',
} as const;

export type SandboxErrorCode = (typeof SandboxErrorCode)[keyof typeof SandboxErrorCode];

export class SandboxError extends Error {
  override readonly name = 'SandboxError';

  constructor(
    readonly code: SandboxErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function isSandboxError(value: unknown, code?: SandboxErrorCode): value is SandboxError {
  return value instanceof SandboxError && (code === undefined || value.code === code);
}
