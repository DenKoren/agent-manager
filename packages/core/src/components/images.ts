import type { Docker } from '../backend/docker.js';
import type { SandboxConfig } from '../config.js';

/** Builds the local images that the helpers use. */
export class Images {
  constructor(
    private readonly docker: Docker,
    private readonly config: SandboxConfig,
  ) {}

  /** The network image: socat and tinyproxy on the helper image. It is built one time. */
  async ensureNetImage(): Promise<void> {
    if (await this.docker.imageExists(this.config.netImage)) return;
    await this.docker.build(
      this.config.netImage,
      `FROM ${this.config.helperImage}\nRUN apk add --no-cache socat tinyproxy iptables ip6tables\n`,
    );
  }
}
