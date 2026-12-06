import { Docker } from './backend/docker.js';
import { VmShell } from './backend/vm.js';
import { AgentNetwork } from './components/agent-network.js';
import { DropZone } from './components/drop-zone.js';
import { Forwarders } from './components/forwarders.js';
import { HostCommands } from './components/host-commands.js';
import { Images } from './components/images.js';
import { WebProxy } from './components/proxy.js';
import { StateStore } from './components/state-store.js';
import { WorkloadLinks } from './components/workload-links.js';
import { loadConfig, type SandboxConfig } from './config.js';
import { type CommandRunner, ProcessRunner } from './exec/runner.js';

/** All components that the operations use. */
export interface Context {
  readonly config: SandboxConfig;
  readonly docker: Docker;
  readonly vm: VmShell;
  readonly zone: DropZone;
  readonly network: AgentNetwork;
  readonly proxy: WebProxy;
  readonly forwarders: Forwarders;
  readonly images: Images;
  readonly state: StateStore;
  readonly links: WorkloadLinks;
  readonly host: HostCommands;
}

export interface ContextOptions {
  /** Runs external commands. Default: child processes. Tests give a fake. */
  runner?: CommandRunner;
  /** Environment variables for the configuration. Default: process.env. */
  env?: Record<string, string | undefined>;
  /** Values that replace the configuration. */
  config?: Partial<SandboxConfig>;
}

export function createContext(options: ContextOptions = {}): Context {
  const config = loadConfig(options.env ?? process.env, options.config);
  const runner = options.runner ?? new ProcessRunner();
  const docker = new Docker(runner);
  const vm = new VmShell(docker, config.helperImage);
  return {
    config,
    docker,
    vm,
    zone: new DropZone(vm, config),
    network: new AgentNetwork(docker, config),
    proxy: new WebProxy(docker, config),
    forwarders: new Forwarders(docker, config),
    images: new Images(docker, config),
    state: new StateStore(config.stateDir),
    links: new WorkloadLinks(docker, config),
    host: new HostCommands(runner),
  };
}
