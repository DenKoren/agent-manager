import { SandboxError, SandboxErrorCode } from '@agent-manager/contract';
import type { Docker, NetworkInfo } from '../backend/docker.js';
import { resourceNames, type SandboxConfig } from '../config.js';

/**
 * The internal network of an agent. It has no access to the internet, to the
 * host computer or to external DNS. Docker enforces this with its own
 * firewall rules in the VM.
 */
export class AgentNetwork {
  constructor(
    private readonly docker: Docker,
    private readonly config: SandboxConfig,
  ) {}

  name(agent: string): string {
    return resourceNames(this.config, agent).network;
  }

  /** Make the network if it does not exist. Returns its information. */
  async ensure(agent: string): Promise<NetworkInfo> {
    const name = this.name(agent);
    let info = await this.docker.network(name);
    if (!info) {
      await this.docker.createNetwork(name, {
        internal: true,
        labels: { [`${this.config.labelPrefix}.agent`]: agent },
      });
      info = await this.docker.network(name);
    }
    if (!info) throw new SandboxError(SandboxErrorCode.BackendFailure, `cannot make network ${name}`);
    if (!info.internal) {
      throw new SandboxError(
        SandboxErrorCode.BackendFailure,
        `network ${name} exists, but it is not internal. Remove it, then try again.`,
      );
    }
    if (info.subnets.length === 0) {
      throw new SandboxError(SandboxErrorCode.BackendFailure, `network ${name} has no IPv4 subnet`);
    }
    return info;
  }

  async remove(agent: string): Promise<void> {
    await this.docker.removeNetwork(this.name(agent));
  }
}
