import {
  type AgentInfo,
  type ConnectResult,
  type MountInfo,
  type MountSpec,
  type MountTargetInfo,
  type NetworkAccess,
  type PortGrant,
  type PortTarget,
  type PrepareResult,
  type RestoreIssue,
  SandboxError,
  SandboxErrorCode,
  type SandboxManager,
} from '../../src/index.js';

/**
 * An in-memory model of a host with sandboxed agents. It is a second,
 * independent implementation of the contract. Its only purpose is to check
 * that the oracle tests are consistent and can pass.
 */

interface SavedAgent {
  name: string;
  createdAt: string;
  /** The saved in-container mount root. Empty: the default. */
  mountRoot: string;
  mounts: MountSpec[];
  ports: PortGrant[];
  web: string[];
  networks: string[];
  internet: boolean;
  group?: string;
}

interface Runtime {
  activeMounts: Set<string>;
  activePorts: Set<string>;
}

interface Workload {
  running: boolean;
  networks: Set<string>;
  /** The in-container mount root that the workload started with. */
  mountRoot: string;
}

/** The default in-container mount root of the stub (it has no agent types). */
export const DEFAULT_MOUNT_ROOT = '/mnt/dyn';

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const ABS_PATH = /^(\/[A-Za-z0-9_.-]+)+$/;
const DOT_PART = /(^|\/)\.\.?(\/|$)/;
/** The directories of a workload that a mount must not cover. */
const RESERVED_PATHS = [
  '/',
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
const ALIAS = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const PATTERN = /^[a-z0-9*?][a-z0-9*?.-]*$/;

function invalid(message: string): never {
  throw new SandboxError(SandboxErrorCode.InvalidArgument, message);
}

/** Check a path in the workload and return it without a trailing slash. */
function mountRootPath(value: string): string {
  const path = value.replace(/\/+$/, '') || '/';
  if (!ABS_PATH.test(path) || DOT_PART.test(path))
    invalid(`incorrect in-container mount root '${value}': use an absolute path`);
  if (RESERVED_PATHS.includes(path))
    invalid(`the in-container mount root cannot be ${value}: the workload uses it`);
  if (RESERVED_PATHS.some((dir) => dir !== '/' && path.startsWith(`${dir}/`)))
    invalid(`the in-container mount root cannot be ${value}: the workload uses a directory above it`);
  return path;
}

function portKey(alias: string, port: number): string {
  return `${alias}:${port}`;
}

function matches(pattern: string, domain: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.]/g, '\\.').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  return re.test(domain);
}

export class StubWorld {
  readonly hostFiles = new Map<string, string>();
  readonly hostDirs = new Set<string>();
  readonly hostServices = new Map<number, string>();
  readonly networks = new Map<string, Map<string, { port: number; reply: string }>>();
  readonly saved = new Map<string, SavedAgent>();
  readonly runtime = new Map<string, Runtime>();
  readonly workloads = new Map<string, Workload>();
  /** Services in workloads, by host name (the agent name). */
  readonly workloadServices = new Map<string, { agent: string; port: number; reply: string }>();
  /** Names of the host computer. The sandbox never reaches them through the web. */
  readonly hostNames = ['localhost', '127.0.0.1', 'host.example'];

  runtimeOf(agent: string): Runtime {
    let r = this.runtime.get(agent);
    if (!r) {
      r = { activeMounts: new Set(), activePorts: new Set() };
      this.runtime.set(agent, r);
    }
    return r;
  }

  restart(): void {
    this.runtime.clear();
    for (const w of this.workloads.values()) w.running = false;
  }
}

export class StubManager implements SandboxManager {
  constructor(private readonly world: StubWorld) {}

  private require(name: string): SavedAgent {
    const agent = this.world.saved.get(name);
    if (!agent) throw new SandboxError(SandboxErrorCode.AgentNotFound, `agent '${name}' not found`);
    return agent;
  }

  private info(a: SavedAgent): AgentInfo {
    const w = this.world.workloads.get(a.name);
    return {
      name: a.name,
      createdAt: a.createdAt,
      ...(a.group ? { group: a.group } : {}),
      workload: w ? (w.running ? 'running' : 'stopped') : 'missing',
      mounts: a.mounts.length,
      ports: a.ports.length,
      web: a.web.length,
      networks: a.networks.length,
    };
  }

  async createAgent({ name, group }: { name: string; group?: string }): Promise<PrepareResult> {
    if (!NAME.test(name)) invalid(`incorrect agent name '${name}'`);
    if (this.world.saved.has(name))
      throw new SandboxError(SandboxErrorCode.AgentExists, `agent '${name}' exists`);
    return this.prepareAgent({ name, ...(group ? { group } : {}) });
  }

  async prepareAgent({ name, group }: { name: string; group?: string }): Promise<PrepareResult> {
    if (!NAME.test(name)) invalid(`incorrect agent name '${name}'`);
    let agent = this.world.saved.get(name);
    const created = !agent;
    if (!agent) {
      agent = {
        name,
        createdAt: new Date().toISOString(),
        mountRoot: '',
        mounts: [],
        ports: [],
        web: [],
        networks: [],
        internet: false,
      };
      this.world.saved.set(name, agent);
    }
    if (group !== undefined) agent.group = group;
    const issues: RestoreIssue[] = [];
    const rt = this.world.runtimeOf(name);
    for (const m of agent.mounts) {
      if (this.world.hostDirs.has(m.hostPath)) rt.activeMounts.add(m.name);
      else issues.push({ kind: 'mount', item: m.name, message: `${m.hostPath} does not exist` });
    }
    for (const p of agent.ports) rt.activePorts.add(portKey(p.alias, p.port));
    return { agent: this.info(agent), created, issues };
  }

  async listAgents(): Promise<AgentInfo[]> {
    return [...this.world.saved.values()].map((a) => this.info(a));
  }

  async getAgent({ name }: { name: string }): Promise<AgentInfo> {
    return this.info(this.require(name));
  }

  async deleteAgent({ name, force }: { name: string; force?: boolean }): Promise<void> {
    this.require(name);
    if (force) this.world.workloads.delete(name);
    if (this.world.workloads.has(name))
      throw new SandboxError(SandboxErrorCode.AgentInUse, 'workload exists');
    this.world.saved.delete(name);
    this.world.runtime.delete(name);
  }

  async addMount(input: {
    agent: string;
    hostPath: string;
    name?: string;
    readOnly?: boolean;
    samePath?: boolean;
  }): Promise<MountInfo> {
    const agent = this.require(input.agent);
    if (!this.world.hostDirs.has(input.hostPath)) invalid(`not a directory: ${input.hostPath}`);
    const name = input.name ?? input.hostPath.split('/').at(-1) ?? '';
    if (!/^[^./\t\n][^/\t\n]*$/.test(name)) invalid(`incorrect mount name '${name}'`);
    if (agent.mounts.some((m) => m.name === name)) throw new SandboxError(SandboxErrorCode.MountExists, name);
    const spec = {
      name,
      hostPath: input.hostPath,
      readOnly: input.readOnly ?? false,
      ...(input.samePath ? { samePath: true } : {}),
    };
    agent.mounts.push(spec);
    this.world.runtimeOf(agent.name).activeMounts.add(name);
    return { ...spec, agent: agent.name, active: true };
  }

  async removeMount(input: { agent: string; name: string }): Promise<void> {
    const agent = this.require(input.agent);
    if (!agent.mounts.some((m) => m.name === input.name))
      throw new SandboxError(SandboxErrorCode.MountNotFound, input.name);
    agent.mounts = agent.mounts.filter((m) => m.name !== input.name);
    this.world.runtimeOf(agent.name).activeMounts.delete(input.name);
  }

  /** The in-container mount root that is in effect: the saved path, or the default. */
  mountTarget(agentName: string): string {
    return this.world.saved.get(agentName)?.mountRoot || DEFAULT_MOUNT_ROOT;
  }

  async setMountTarget({ agent: name, root }: { agent: string; root: string }): Promise<MountTargetInfo> {
    const agent = this.require(name);
    agent.mountRoot = root.trim() === '' ? '' : mountRootPath(root.trim());
    const effective = this.mountTarget(name);
    const workload = this.world.workloads.get(name);
    return {
      agent: name,
      root: agent.mountRoot,
      effective,
      restart: Boolean(workload?.running) && workload?.mountRoot !== effective,
    };
  }

  async listMounts({ agent: name }: { agent: string }): Promise<MountInfo[]> {
    const agent = this.require(name);
    const rt = this.world.runtimeOf(name);
    return agent.mounts.map((m) => ({ ...m, agent: name, active: rt.activeMounts.has(m.name) }));
  }

  async allowPort(input: {
    agent: string;
    target: PortTarget;
    alias?: string;
    port?: number;
    networks?: string[];
  }): Promise<PortGrant> {
    const agent = this.require(input.agent);
    const { host, port: tport } = input.target;
    const lport = input.port ?? tport;
    for (const p of [tport, lport])
      if (!Number.isInteger(p) || p < 1 || p > 65535) invalid(`incorrect port ${p}`);
    const alias = input.alias ?? (host === 'localhost' ? 'host' : (host.split('.')[0] ?? ''));
    if (!ALIAS.test(alias)) invalid(`incorrect alias '${alias}'`);
    const existing = agent.ports.find((p) => p.alias === alias && p.port === lport);
    const grant: PortGrant = {
      alias,
      port: lport,
      target: { host, port: tport },
      networks: input.networks ?? [],
    };
    if (existing) {
      if (existing.target.host !== host || existing.target.port !== tport) {
        throw new SandboxError(SandboxErrorCode.GrantConflict, `${alias}:${lport} is used`);
      }
    } else {
      agent.ports.push(grant);
    }
    this.world.runtimeOf(agent.name).activePorts.add(portKey(alias, lport));
    return existing ?? grant;
  }

  async denyPort(input: { agent: string; alias: string; port?: number }): Promise<void> {
    const agent = this.require(input.agent);
    const removed = agent.ports.filter(
      (p) => p.alias === input.alias && (input.port === undefined || p.port === input.port),
    );
    if (removed.length === 0) throw new SandboxError(SandboxErrorCode.GrantNotFound, input.alias);
    agent.ports = agent.ports.filter((p) => !removed.includes(p));
    for (const p of removed) this.world.runtimeOf(agent.name).activePorts.delete(portKey(p.alias, p.port));
  }

  async allowWeb(input: { agent: string; patterns: string[] }): Promise<string[]> {
    const agent = this.require(input.agent);
    for (const p of input.patterns) if (!PATTERN.test(p)) invalid(`incorrect pattern '${p}'`);
    for (const p of input.patterns) if (!agent.web.includes(p)) agent.web.push(p);
    return [...agent.web];
  }

  async denyWeb(input: { agent: string; patterns: string[] }): Promise<string[]> {
    const agent = this.require(input.agent);
    agent.web = agent.web.filter((p) => !input.patterns.includes(p));
    return [...agent.web];
  }

  async setInternet(input: { agent: string; enabled: boolean }): Promise<NetworkAccess> {
    const agent = this.require(input.agent);
    agent.internet = input.enabled;
    return this.getNetworkAccess({ agent: agent.name });
  }

  async connectNetwork(input: { agent: string; network: string }): Promise<ConnectResult> {
    const agent = this.require(input.agent);
    if (!this.world.networks.has(input.network))
      throw new SandboxError(SandboxErrorCode.NetworkNotFound, input.network);
    const w = this.world.workloads.get(agent.name);
    if (!w) throw new SandboxError(SandboxErrorCode.WorkloadMissing, agent.name);
    w.networks.add(input.network);
    if (!agent.networks.includes(input.network)) agent.networks.push(input.network);
    return { network: input.network, internal: true };
  }

  async disconnectNetwork(input: { agent: string; network: string }): Promise<void> {
    const agent = this.require(input.agent);
    this.world.workloads.get(agent.name)?.networks.delete(input.network);
    agent.networks = agent.networks.filter((n) => n !== input.network);
  }

  async getNetworkAccess({ agent: name }: { agent: string }): Promise<NetworkAccess> {
    const agent = this.require(name);
    const rt = this.world.runtimeOf(name);
    return {
      agent: name,
      ports: agent.ports.map((p) => ({ ...p, active: rt.activePorts.has(portKey(p.alias, p.port)) })),
      web: [...agent.web],
      webActive: true,
      internet: agent.internet,
      networks: [...agent.networks],
    };
  }

  // ----- Used by the stub probe -----

  resolveFile(agentName: string, path: string, root: string): { hostPath: string; readOnly: boolean } | null {
    const w = this.world.workloads.get(agentName);
    const agent = this.world.saved.get(agentName);
    if (!w?.running || !agent) return null;
    for (const m of agent.mounts) {
      if (
        m.samePath &&
        path.startsWith(`${m.hostPath}/`) &&
        this.world.runtimeOf(agentName).activeMounts.has(m.name)
      ) {
        return { hostPath: path, readOnly: m.readOnly };
      }
    }
    if (!path.startsWith(`${root}/`)) return null;
    const [name, ...rest] = path.slice(root.length + 1).split('/');
    const mount = agent.mounts.find((m) => m.name === name);
    if (!mount || !this.world.runtimeOf(agentName).activeMounts.has(mount.name)) return null;
    return { hostPath: [mount.hostPath, ...rest].join('/'), readOnly: mount.readOnly };
  }

  tcp(agentName: string, host: string, port: number): string | null {
    const w = this.world.workloads.get(agentName);
    const agent = this.world.saved.get(agentName);
    if (!w?.running || !agent) return null;
    const grant = agent.ports.find((p) => p.alias === host && p.port === port);
    if (grant && this.world.runtimeOf(agentName).activePorts.has(portKey(grant.alias, grant.port))) {
      return grant.target.host === 'localhost'
        ? (this.world.hostServices.get(grant.target.port) ?? null)
        : null;
    }
    const target = this.world.workloadServices.get(host);
    if (target && target.port === port) {
      const other = this.world.saved.get(target.agent);
      const running = this.world.workloads.get(target.agent)?.running;
      if (running && other?.group && other.group === agent.group) return target.reply;
    }
    for (const network of w.networks) {
      const service = this.world.networks.get(network)?.get(host);
      if (service && service.port === port) return service.reply;
    }
    return null;
  }

  httpGet(agentName: string, url: string): string | null {
    const host = new URL(url).hostname;
    if (this.world.hostNames.includes(host)) return null;
    return this.web(agentName, host) ? 'ok' : null;
  }

  web(agentName: string, domain: string): boolean {
    const w = this.world.workloads.get(agentName);
    const agent = this.world.saved.get(agentName);
    if (!w?.running || !agent) return false;
    if (agent.internet && !this.world.hostNames.includes(domain)) return true;
    return agent.web.some((p) => matches(p, domain));
  }
}
