import { type PortTarget, SandboxError, SandboxErrorCode } from '@agent-manager/contract';

/** Validation rules for all user input. Each function throws INVALID_ARGUMENT. */

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const MOUNT_NAME = /^[^./\t\n][^/\t\n]*$/;
const ALIAS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const HOST = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const PATTERN = /^[a-z0-9*?][a-z0-9*?.-]*$/;
const PORT = /^[1-9][0-9]{0,4}$/;

function invalid(message: string): never {
  throw new SandboxError(SandboxErrorCode.InvalidArgument, message);
}

/** Agent and network names: the Docker rule for container names. */
export function assertName(kind: string, value: string): string {
  if (!NAME.test(value)) invalid(`incorrect ${kind}: '${value}'`);
  return value;
}

export const assertAgentName = (value: string) => assertName('agent name', value);
export const assertNetworkName = (value: string) => assertName('network name', value);

/** Any characters, but not "/", tab or newline, and not "." at the start. */
export function assertMountName(value: string): string {
  if (!MOUNT_NAME.test(value)) {
    invalid(`incorrect mount name: '${value}'. Do not use '/', a tab, a newline or a '.' at the start.`);
  }
  return value;
}

/** One DNS label. A dot is not permitted, so that an alias cannot hide a real domain from the proxy. */
export function assertAlias(value: string): string {
  if (!ALIAS.test(value)) {
    invalid(`incorrect alias: '${value}'. Use lowercase letters, digits and '-'. Do not use dots.`);
  }
  return value;
}

export function assertPort(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 65535) invalid(`incorrect port: '${value}'`);
  return value;
}

/** A host name or an IPv4 address. IPv6 is not supported. */
export function assertHost(value: string): string {
  if (!HOST.test(value)) {
    invalid(`incorrect host: '${value}'. Use a host name or an IPv4 address. IPv6 is not supported.`);
  }
  return value;
}

/** A domain pattern for the web allowlist. The result is in lowercase. */
export function assertWebPattern(value: string): string {
  const lower = value.toLowerCase();
  if (!PATTERN.test(lower)) invalid(`incorrect pattern: '${value}'`);
  return lower;
}

export function isIPv4(host: string): boolean {
  return /^[0-9.]+$/.test(host);
}

/**
 * The directories of a workload container. A mount over one of them, or over a
 * path inside one, hides the directory that the workload uses.
 */
export const RESERVED_MOUNT_TARGETS = [
  '/root',
  '/etc',
  '/usr',
  '/bin',
  '/lib',
  '/home',
  '/tmp',
  '/var',
  '/proc',
  '/sys',
  '/dev',
  '/run',
  '/boot',
];

const ABS_PATH = /^(\/[A-Za-z0-9_.-]+)+$/;
const DOT_PART = /(^|\/)\.\.?(\/|$)/;

/**
 * A path in the workload for the drop zone (an "in-container mount root").
 * The result has no trailing slash. The directories of the workload are
 * refused, and also `/workspace`: the program that starts the workload may
 * mount its own directory there (Hermes does), the drop zone goes inside it.
 * `kind` names the setting in the error message.
 */
export function assertMountTarget(value: string, kind = 'in-container mount root'): string {
  const path = value.replace(/\/+$/, '') || '/';
  if (!ABS_PATH.test(path) || DOT_PART.test(path)) {
    invalid(`incorrect ${kind}: '${value}'. Use an absolute path with letters, digits, '_', '.' and '-'.`);
  }
  if (path === '/') {
    invalid(
      `the ${kind} cannot be ${value}: the workload uses it. Use a new directory, for example /mnt/dyn.`,
    );
  }
  const reserved = RESERVED_MOUNT_TARGETS.find((dir) => path === dir || path.startsWith(`${dir}/`));
  if (reserved) {
    invalid(
      `the ${kind} cannot be ${value}: the workload uses ${reserved}. ` +
        'Use a new directory, for example /mnt/dyn or /workspace/dyn.',
    );
  }
  if (path === '/workspace') {
    invalid(
      `the ${kind} cannot be ${value}: the program that starts the workload may mount its own ` +
        'directory there (Hermes does). Use a directory inside it, for example /workspace/dyn.',
    );
  }
  return path;
}

/** True for names of the host computer. */
export function isHostComputer(host: string): boolean {
  return ['localhost', '127.0.0.1', 'host.docker.internal', 'host.orb.internal'].includes(host);
}

/** Parse "HOST:PORT". */
export function parseTarget(text: string): PortTarget {
  const m = /^(.+):([0-9]+)$/.exec(text);
  if (!m?.[1] || !m[2]) invalid(`incorrect target: '${text}'. Use HOST:PORT.`);
  return { host: assertHost(m[1]), port: parsePort(m[2]) };
}

/** Parse a port number from text. A leading zero is not permitted. */
export function parsePort(text: string): number {
  if (!PORT.test(text)) invalid(`incorrect port: '${text}'`);
  return assertPort(Number(text));
}

/** Parse "ALIAS" or "ALIAS:PORT". */
export function parseAliasPort(text: string): { alias: string; port?: number } {
  const [alias = '', port] = text.split(':', 2);
  assertAlias(alias);
  return port === undefined ? { alias } : { alias, port: parsePort(port) };
}
