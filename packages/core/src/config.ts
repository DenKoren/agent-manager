import { homedir } from 'node:os';
import { join } from 'node:path';
import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';

export const DEFAULT_HELPER_IMAGE =
  'alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f';

export interface SandboxConfig {
  /** Directory for saved agent state. */
  stateDir: string;
  /** Drop zone root in the OrbStack VM. */
  vmRoot: string;
  /** Path of the drop zone in the workload. */
  mountTarget: string;
  /** Image for the privileged VM helper and the base of the network image. */
  helperImage: string;
  /** Local image with socat and tinyproxy. */
  netImage: string;
  /** Prefix of Docker resource names: network "<prefix>-NAME", proxy "<prefix>-NAME-proxy". */
  prefix: string;
  /** Prefix of Docker labels. */
  labelPrefix: string;
  /** Port of the web proxy. */
  proxyPort: number;
}

const SAFE_PATH = /^(\/[A-Za-z0-9_.-]+)+$/;
const DOT_PART = /(^|\/)\.\.?(\/|$)/;
const PREFIX = /^[a-z][a-z0-9-]*$/;

function checkPath(key: string, value: string): void {
  if (!SAFE_PATH.test(value) || DOT_PART.test(value)) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `incorrect ${key}: '${value}'. Use an absolute path with letters, digits, '_', '.' and '-'.`,
    );
  }
}

/**
 * Make the configuration from environment variables and overrides.
 * Variables: AGENT_MANAGER_STATE_DIR, AGENT_MANAGER_VM_ROOT, AGENT_MANAGER_MOUNT_TARGET, AGENT_MANAGER_HELPER_IMAGE, AGENT_MANAGER_PREFIX.
 */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<SandboxConfig> = {},
): SandboxConfig {
  const configHome = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const config: SandboxConfig = {
    stateDir: env.AGENT_MANAGER_STATE_DIR || join(configHome, 'agent-manager'),
    vmRoot: env.AGENT_MANAGER_VM_ROOT || '/srv/agent-manager',
    mountTarget: env.AGENT_MANAGER_MOUNT_TARGET || '/mnt/dyn',
    helperImage: env.AGENT_MANAGER_HELPER_IMAGE || DEFAULT_HELPER_IMAGE,
    netImage: 'agent-manager-net:2',
    prefix: env.AGENT_MANAGER_PREFIX || 'agm',
    labelPrefix: 'agent-manager',
    proxyPort: 8888,
    ...overrides,
  };
  checkPath('vmRoot', config.vmRoot);
  checkPath('mountTarget', config.mountTarget);
  // The workload (and Hermes, which mounts its own /root and /workspace) needs these paths.
  const reserved = ['/', '/root', '/workspace', '/etc', '/usr', '/bin', '/lib', '/home', '/tmp', '/var'];
  if (reserved.includes(config.mountTarget.replace(/\/+$/, '') || '/')) {
    throw new SandboxError(
      SandboxErrorCode.InvalidArgument,
      `the mount target cannot be ${config.mountTarget}: the workload uses it. Use a new directory, for example /mnt/dyn.`,
    );
  }
  if (!PREFIX.test(config.prefix)) {
    throw new SandboxError(SandboxErrorCode.InvalidArgument, `incorrect prefix: '${config.prefix}'`);
  }
  return config;
}

/** Names of the Docker resources of one agent. */
export function resourceNames(config: SandboxConfig, agent: string) {
  const base = `${config.prefix}-${agent}`;
  return {
    network: base,
    proxy: `${base}-proxy`,
    proxyAlias: `${config.prefix}-proxy`,
    forwarder: (alias: string) => `${base}-fwd-${alias}`,
    group: (group: string) => `${config.prefix}-group-${group}`,
    /** Compose project of a workload that the tool starts. */
    project: base,
    zone: `${config.vmRoot}/${agent}`,
  };
}
