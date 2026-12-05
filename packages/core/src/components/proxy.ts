import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { Docker } from '../backend/docker.js';
import { PROXY_APPLY, PROXY_MAIN, PROXY_READ } from '../backend/scripts.js';
import { resourceNames, type SandboxConfig } from '../config.js';

/**
 * The web proxy of an agent (tinyproxy). It starts on the "bridge" network
 * (internet access) and is connected to the agent network with an alias.
 * Only clients from the agent network can use it. All domains are refused
 * until they are in the allowlist. CONNECT is permitted only to port 443 and
 * to the extra ports (the local ports of the forwarders).
 */
export class WebProxy {
  constructor(
    private readonly docker: Docker,
    private readonly config: SandboxConfig,
  ) {}

  name(agent: string): string {
    return resourceNames(this.config, agent).proxy;
  }

  alias(): string {
    return resourceNames(this.config, '').proxyAlias;
  }

  url(): string {
    return `http://${this.alias()}:${this.config.proxyPort}`;
  }

  /** Make sure that the proxy exists, runs and is on the agent network. */
  async ensure(agent: string, subnets: readonly string[]): Promise<void> {
    const name = this.name(agent);
    const network = resourceNames(this.config, agent).network;
    const info = await this.docker.container(name);
    if (!info) {
      await this.docker.run({
        name,
        image: this.config.netImage,
        detach: true,
        restart: 'unless-stopped',
        network: 'bridge',
        labels: { [`${this.config.labelPrefix}.agent`]: agent, [`${this.config.labelPrefix}.role`]: 'proxy' },
        env: { PORT: String(this.config.proxyPort), ALLOW_NETS: subnets.join(' ') },
        command: ['sh', '-c', PROXY_MAIN],
      });
      try {
        await this.docker.connect(network, name, [this.alias()]);
      } catch (error) {
        await this.docker.remove(name);
        throw error;
      }
      return;
    }
    if (!info.running) await this.docker.start(name);
    if (!info.networks.includes(network)) await this.docker.connect(network, name, [this.alias()]);
  }

  /** Replace the allowlist and the extra CONNECT ports. Open connections stay open. */
  async apply(agent: string, patterns: readonly string[], ports: readonly number[]): Promise<void> {
    const r = await this.docker.exec(this.name(agent), [
      'sh',
      '-c',
      PROXY_APPLY,
      'sh',
      ...patterns,
      '--',
      ...ports.map(String),
    ]);
    if (r.code !== 0) {
      throw new SandboxError(
        SandboxErrorCode.BackendFailure,
        `cannot update the proxy of '${agent}': ${r.stderr.trim()}`,
      );
    }
  }

  /** The allowlist in the proxy now. */
  async patterns(agent: string): Promise<string[]> {
    const r = await this.docker.exec(this.name(agent), ['sh', '-c', PROXY_READ]);
    return r.code === 0 ? r.stdout.split('\n').filter(Boolean) : [];
  }

  async remove(agent: string): Promise<void> {
    await this.docker.remove(this.name(agent));
  }
}
