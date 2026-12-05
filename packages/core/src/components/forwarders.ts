import { type PortTarget, SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { Docker } from '../backend/docker.js';
import { FORWARDER_CHECK, FORWARDER_MAIN } from '../backend/scripts.js';
import { resourceNames, type SandboxConfig } from '../config.js';
import { isHostComputer } from '../validate.js';

export interface ForwarderRule {
  port: number;
  target: PortTarget;
}

/** All rules of one alias. One forwarder container serves one alias. */
export interface ForwarderSpec {
  alias: string;
  rules: ForwarderRule[];
  networks: string[];
}

export interface ForwarderStatus extends ForwarderSpec {
  container: string;
  running: boolean;
}

/** Compare two specs (the order of rules and networks is not important). */
export function sameSpec(a: ForwarderSpec, b: ForwarderSpec): boolean {
  const key = (s: ForwarderSpec) =>
    JSON.stringify({
      alias: s.alias,
      rules: s.rules.map((r) => `${r.port}=${r.target.host}:${r.target.port}`).sort(),
      networks: [...s.networks].sort(),
    });
  return key(a) === key(b);
}

/** The socat target. A service on the host computer is reached through host.docker.internal. */
export function socatTarget(target: PortTarget): string {
  const host = isHostComputer(target.host) ? 'host.docker.internal' : target.host;
  return `${host}:${target.port}`;
}

/**
 * Port forwarders. A forwarder is a socat container on "bridge" (internet and
 * host access) and on the extra networks. It has the alias on the agent
 * network. It accepts connections only from the agent subnet.
 */
export class Forwarders {
  constructor(
    private readonly docker: Docker,
    private readonly config: SandboxConfig,
  ) {}

  private label(key: string): string {
    return `${this.config.labelPrefix}.${key}`;
  }

  name(agent: string, alias: string): string {
    return resourceNames(this.config, agent).forwarder(alias);
  }

  async list(agent: string): Promise<ForwarderStatus[]> {
    const containers = await this.docker.containers({
      [this.label('agent')]: agent,
      [this.label('role')]: 'forward',
    });
    return containers
      .filter((c) => !c.name.endsWith('-new'))
      .map((c) => {
        const spec = JSON.parse(c.labels[this.label('spec')] ?? '{}') as Partial<ForwarderSpec>;
        return {
          alias: spec.alias ?? '',
          rules: spec.rules ?? [],
          networks: spec.networks ?? [],
          container: c.name,
          running: c.running,
        };
      })
      .sort((a, b) => a.alias.localeCompare(b.alias));
  }

  /**
   * Make (or remake) the forwarder of one alias. The new forwarder starts
   * first and must listen on all ports. If it fails, the old forwarder does not
   * change. After a change, open connections of this alias stop.
   */
  async apply(agent: string, spec: ForwarderSpec, subnet: string): Promise<void> {
    const name = this.name(agent, spec.alias);
    const temp = `${name}-new`;
    const network = resourceNames(this.config, agent).network;
    await this.docker.remove(temp);
    await this.docker.run({
      name: temp,
      image: this.config.netImage,
      detach: true,
      restart: 'unless-stopped',
      network: 'bridge',
      labels: {
        [this.label('agent')]: agent,
        [this.label('role')]: 'forward',
        [this.label('spec')]: JSON.stringify({
          alias: spec.alias,
          rules: spec.rules,
          networks: spec.networks,
        }),
      },
      env: { LISTEN_RANGE: subnet },
      command: [
        'sh',
        '-c',
        FORWARDER_MAIN,
        'sh',
        ...spec.rules.map((r) => `${r.port}=${socatTarget(r.target)}`),
      ],
    });
    try {
      for (const n of spec.networks) {
        if (n !== 'bridge') await this.docker.connect(n, temp);
      }
      await this.docker.connect(network, temp, [spec.alias]);
      const check = await this.docker.exec(temp, [
        'sh',
        '-c',
        FORWARDER_CHECK,
        'sh',
        ...spec.rules.map((r) => String(r.port)),
      ]);
      if (check.code !== 0) {
        throw new SandboxError(
          SandboxErrorCode.BackendFailure,
          `the forwarder for '${spec.alias}' does not listen`,
        );
      }
    } catch (error) {
      await this.docker.remove(temp);
      throw error;
    }
    await this.docker.remove(name);
    await this.docker.rename(temp, name);
  }

  async remove(agent: string, alias: string): Promise<void> {
    await this.docker.remove(this.name(agent, alias));
  }

  async removeAll(agent: string): Promise<void> {
    for (const f of await this.list(agent)) await this.docker.remove(f.container);
  }
}
