import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { Docker } from '../backend/docker.js';
import { PROXY_APPLY, PROXY_MAIN, PROXY_READ } from '../backend/scripts.js';
import { resourceNames, type SandboxConfig } from '../config.js';

/** Version of the proxy container. A proxy with another version is made again. */
export const PROXY_VERSION = '2';

/**
 * The web proxy of an agent (tinyproxy). It starts on the "bridge" network
 * (internet access) and is connected to the agent network with an alias.
 * Only clients from the agent network can use it. A firewall in the proxy
 * container refuses connections to the host computer and to private networks.
 *
 * Allowlist mode (default): all domains are refused until they are in the
 * allowlist. CONNECT is permitted only to port 443 and to the extra ports
 * (the local ports of the forwarders).
 * Internet mode: all public domains and ports are permitted.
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

  private label(key: string): string {
    return `${this.config.labelPrefix}.${key}`;
  }

  /**
   * Make sure that the proxy exists, runs and is on the agent network.
   * A proxy of an older version is made again (its open connections stop).
   * After a new proxy is made, call `apply`: a new proxy refuses all domains.
   * Returns true if a new proxy was made.
   */
  async ensure(agent: string, subnets: readonly string[]): Promise<boolean> {
    const name = this.name(agent);
    const network = resourceNames(this.config, agent).network;
    let info = await this.docker.container(name);
    if (info && info.labels[this.label('proxy-version')] !== PROXY_VERSION) {
      await this.docker.remove(name);
      info = null;
    }
    if (!info) {
      await this.docker.run({
        name,
        image: this.config.netImage,
        detach: true,
        restart: 'unless-stopped',
        network: 'bridge',
        labels: {
          [this.label('agent')]: agent,
          [this.label('role')]: 'proxy',
          [this.label('proxy-version')]: PROXY_VERSION,
        },
        env: { PORT: String(this.config.proxyPort), ALLOW_NETS: subnets.join(' ') },
        extra: ['--cap-add', 'NET_ADMIN'],
        command: ['sh', '-c', PROXY_MAIN],
      });
      try {
        await this.docker.connect(network, name, [this.alias()]);
      } catch (error) {
        await this.docker.remove(name);
        throw error;
      }
      return true;
    }
    if (!info.running) await this.docker.start(name);
    if (!info.networks.includes(network)) await this.docker.connect(network, name, [this.alias()]);
    return false;
  }

  /** Replace the allowlist, the extra CONNECT ports and the mode. Open connections stay open. */
  async apply(
    agent: string,
    patterns: readonly string[],
    ports: readonly number[],
    internet: boolean,
  ): Promise<void> {
    const r = await this.docker.exec(this.name(agent), [
      'sh',
      '-c',
      PROXY_APPLY,
      'sh',
      ...patterns,
      '--',
      ...ports.map(String),
      '--',
      internet ? '1' : '0',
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
