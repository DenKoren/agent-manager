import { defineOperation } from '../operation.js';

export interface Settings {
  /** Path of the drop zone in the workload: mount `<name>` is at `<mountTarget>/<name>`. */
  mountTarget: string;
  /** URL of the web proxy in the workload. */
  proxyUrl: string;
  /** Drop zone root in the OrbStack VM. */
  vmRoot: string;
  /** Directory of the saved agent state. */
  stateDir: string;
}

export const getSettings = defineOperation<void, Settings>({
  name: 'getSettings',
  summary: 'Show the settings of the agent manager',
  async run(ctx) {
    return {
      mountTarget: ctx.config.mountTarget,
      proxyUrl: ctx.proxy.url(),
      vmRoot: ctx.config.vmRoot,
      stateDir: ctx.config.stateDir,
    };
  },
});
