import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { CommandRunner, RunOptions, RunResult } from '../exec/runner.js';

export interface ContainerMount {
  source: string;
  destination: string;
  propagation: string;
  readWrite: boolean;
}

export interface ContainerInfo {
  id: string;
  name: string;
  running: boolean;
  status: string;
  pid: number;
  labels: Record<string, string>;
  mounts: ContainerMount[];
  networks: string[];
}

export interface NetworkInfo {
  name: string;
  internal: boolean;
  subnets: string[];
  labels: Record<string, string>;
}

export interface RunSpec {
  image: string;
  name?: string;
  detach?: boolean;
  remove?: boolean;
  privileged?: boolean;
  pidHost?: boolean;
  network?: string;
  networkAliases?: string[];
  restart?: string;
  labels?: Record<string, string>;
  env?: Record<string, string>;
  mounts?: string[];
  /** Extra "docker run" arguments, before the image. */
  extra?: readonly string[];
  command?: readonly string[];
}

const UNAVAILABLE =
  /Cannot connect to the Docker daemon|Is the docker daemon running|docker: .*ENOENT|command not found/i;
const NO_SUCH = /No such (container|network|object|image)|not found/i;

/** Make the "docker run" arguments for a spec. Exported for unit tests. */
export function runArgs(spec: RunSpec): string[] {
  const args = ['run'];
  if (spec.detach) args.push('-d');
  if (spec.remove) args.push('--rm');
  if (spec.name) args.push('--name', spec.name);
  if (spec.privileged) args.push('--privileged');
  if (spec.pidHost) args.push('--pid=host');
  if (spec.network) args.push('--network', spec.network);
  for (const alias of spec.networkAliases ?? []) args.push('--network-alias', alias);
  if (spec.restart) args.push('--restart', spec.restart);
  for (const [k, v] of Object.entries(spec.labels ?? {})) args.push('--label', `${k}=${v}`);
  for (const [k, v] of Object.entries(spec.env ?? {})) args.push('-e', `${k}=${v}`);
  for (const m of spec.mounts ?? []) args.push('--mount', m);
  args.push(...(spec.extra ?? []), spec.image, ...(spec.command ?? []));
  return args;
}

interface RawContainer {
  Id: string;
  Name: string;
  State?: { Running?: boolean; Status?: string; Pid?: number };
  Config?: { Labels?: Record<string, string> | null };
  Mounts?: { Source?: string; Destination?: string; Propagation?: string; RW?: boolean }[];
  NetworkSettings?: { Networks?: Record<string, unknown> | null };
}

interface RawNetwork {
  Name: string;
  Internal?: boolean;
  IPAM?: { Config?: { Subnet?: string }[] | null };
  Labels?: Record<string, string> | null;
}

export function parseContainer(raw: RawContainer): ContainerInfo {
  return {
    id: raw.Id,
    name: raw.Name.replace(/^\//, ''),
    running: raw.State?.Running ?? false,
    status: raw.State?.Status ?? 'unknown',
    pid: raw.State?.Pid ?? 0,
    labels: raw.Config?.Labels ?? {},
    mounts: (raw.Mounts ?? []).map((m) => ({
      source: m.Source ?? '',
      destination: m.Destination ?? '',
      propagation: m.Propagation ?? '',
      readWrite: m.RW ?? true,
    })),
    networks: Object.keys(raw.NetworkSettings?.Networks ?? {}),
  };
}

export function parseNetwork(raw: RawNetwork): NetworkInfo {
  return {
    name: raw.Name,
    internal: raw.Internal ?? false,
    subnets: (raw.IPAM?.Config ?? []).map((c) => c.Subnet ?? '').filter((s) => /^[0-9.]+\/[0-9]+$/.test(s)),
    labels: raw.Labels ?? {},
  };
}

/** A typed wrapper around the Docker CLI. */
export class Docker {
  constructor(private readonly runner: CommandRunner) {}

  /** Run a docker command and return the raw result. */
  raw(args: readonly string[], options?: RunOptions): Promise<RunResult> {
    return this.runner.run('docker', args, options);
  }

  /** Run a docker command. Throw a SandboxError if it fails. Return the trimmed output. */
  async ok(args: readonly string[], options?: RunOptions): Promise<string> {
    const result = await this.raw(args, options);
    if (result.code !== 0) throw Docker.error(args, result);
    return result.stdout.trim();
  }

  static error(args: readonly string[], result: RunResult): SandboxError {
    const text = result.stderr.trim() || result.stdout.trim() || `exit code ${result.code}`;
    const code =
      UNAVAILABLE.test(text) || result.code === 127
        ? SandboxErrorCode.BackendUnavailable
        : SandboxErrorCode.BackendFailure;
    return new SandboxError(code, `docker ${args[0] ?? ''} failed: ${text}`, {
      args: [...args],
      exitCode: result.code,
    });
  }

  /**
   * Follow the start events of containers until the stream ends (for example,
   * Docker stops) or the signal aborts. `onStart` gets the container ID and
   * its attributes (the name and the labels).
   */
  async containerStarts(
    onStart: (id: string, attributes: Record<string, string>) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const args = [
      'events',
      '--filter',
      'type=container',
      '--filter',
      'event=start',
      '--format',
      '{{json .}}',
    ];
    await this.raw(args, {
      ...(signal ? { signal } : {}),
      onStdoutLine: (line) => {
        try {
          const event = JSON.parse(line) as { Actor?: { ID?: string; Attributes?: Record<string, string> } };
          if (event.Actor?.ID) onStart(event.Actor.ID, event.Actor.Attributes ?? {});
        } catch {
          // Not an event line.
        }
      },
    });
  }

  async ping(): Promise<void> {
    await this.ok(['version', '--format', '{{.Server.Version}}']);
  }

  async container(name: string): Promise<ContainerInfo | null> {
    const result = await this.raw(['container', 'inspect', name]);
    if (result.code !== 0) {
      if (NO_SUCH.test(result.stderr)) return null;
      throw Docker.error(['container', 'inspect', name], result);
    }
    const [raw] = JSON.parse(result.stdout) as RawContainer[];
    return raw ? parseContainer(raw) : null;
  }

  /** Containers that have all of these labels. */
  async containers(labels: Record<string, string>): Promise<ContainerInfo[]> {
    const filters = Object.entries(labels).flatMap(([k, v]) => ['--filter', `label=${k}=${v}`]);
    const ids = (await this.ok(['ps', '-a', '-q', ...filters])).split('\n').filter(Boolean);
    if (ids.length === 0) return [];
    const out = await this.ok(['container', 'inspect', ...ids]);
    return (JSON.parse(out) as RawContainer[]).map(parseContainer);
  }

  async network(name: string): Promise<NetworkInfo | null> {
    const result = await this.raw(['network', 'inspect', name]);
    if (result.code !== 0) {
      if (NO_SUCH.test(result.stderr)) return null;
      throw Docker.error(['network', 'inspect', name], result);
    }
    const [raw] = JSON.parse(result.stdout) as RawNetwork[];
    return raw ? parseNetwork(raw) : null;
  }

  async networks(): Promise<NetworkInfo[]> {
    const ids = (await this.ok(['network', 'ls', '-q'])).split('\n').filter(Boolean);
    if (ids.length === 0) return [];
    return (JSON.parse(await this.ok(['network', 'inspect', ...ids])) as RawNetwork[]).map(parseNetwork);
  }

  async createNetwork(
    name: string,
    options: { internal: boolean; labels: Record<string, string> },
  ): Promise<void> {
    const labels = Object.entries(options.labels).flatMap(([k, v]) => ['--label', `${k}=${v}`]);
    await this.ok(['network', 'create', ...(options.internal ? ['--internal'] : []), ...labels, name]);
  }

  async removeNetwork(name: string): Promise<void> {
    const result = await this.raw(['network', 'rm', name]);
    if (result.code !== 0 && !NO_SUCH.test(result.stderr))
      throw Docker.error(['network', 'rm', name], result);
  }

  async connect(network: string, container: string, aliases: readonly string[] = []): Promise<void> {
    await this.ok(['network', 'connect', ...aliases.flatMap((a) => ['--alias', a]), network, container]);
  }

  async disconnect(network: string, container: string): Promise<void> {
    await this.ok(['network', 'disconnect', network, container]);
  }

  /** Run a container. Return the output (the container ID for a detached container). */
  run(spec: RunSpec, options?: RunOptions): Promise<string> {
    return this.ok(runArgs(spec), options);
  }

  /** Remove a container. No error if it does not exist. */
  async remove(name: string): Promise<void> {
    const result = await this.raw(['rm', '-f', name]);
    if (result.code !== 0 && !NO_SUCH.test(result.stderr)) throw Docker.error(['rm', '-f', name], result);
  }

  async start(name: string): Promise<void> {
    await this.ok(['start', name]);
  }

  async stop(name: string, timeoutSeconds = 10): Promise<void> {
    await this.ok(['stop', '-t', String(timeoutSeconds), name]);
  }

  async rename(from: string, to: string): Promise<void> {
    await this.ok(['rename', from, to]);
  }

  /** Run a command in a container and return the raw result. */
  exec(
    container: string,
    command: readonly string[],
    options?: RunOptions & { user?: string },
  ): Promise<RunResult> {
    const { user, ...runOptions } = options ?? {};
    return this.raw(
      [
        'exec',
        ...(runOptions.input !== undefined ? ['-i'] : []),
        ...(user ? ['-u', user] : []),
        container,
        ...command,
      ],
      runOptions,
    );
  }

  async imageExists(image: string): Promise<boolean> {
    return (await this.raw(['image', 'inspect', image])).code === 0;
  }

  async build(tag: string, dockerfile: string): Promise<void> {
    await this.ok(['build', '-q', '-t', tag, '-'], { input: dockerfile });
  }
}
