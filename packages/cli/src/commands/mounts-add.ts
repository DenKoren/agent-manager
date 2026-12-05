import { paint } from '../output.js';
import { defineCommand, optionalStr, str } from '../spec.js';

export default defineCommand({
  path: ['mounts', 'add'],
  summary: 'Attach a host directory to an agent (no restart)',
  description:
    'Attach HOST_PATH to the agent. In the workload, it is at <drop zone>/MOUNT_NAME.\n' +
    'The default MOUNT_NAME is the last part of HOST_PATH. The mount is saved and "prepare" restores it.\n' +
    'Give the mode each time: --ro (read-only) or --rw (read-write). There is no default.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'hostPath', complete: 'directory' },
    { name: 'mountName', required: false },
  ],
  options: [
    { flags: '-r, --ro', description: 'read-only: the workload cannot change the files' },
    { flags: '-w, --rw', description: 'read-write: the workload can change and delete the files' },
  ],
  examples: [
    'agent-manager mount add --rw hermes ~/work/project',
    'agent-manager mount add --ro hermes ~/work/docs refs',
  ],
  async run(ctx, args, opts) {
    if ((opts.ro === true) === (opts.rw === true)) {
      ctx.output.stderr(
        `${paint(ctx.output, 'red', 'error:')} give the mode: --ro (read-only) or --rw (read-write), not both\n`,
      );
      return 2;
    }
    const toolkit = ctx.toolkit();
    const mount = await toolkit.addMount({
      agent: str(args, 'agent'),
      hostPath: str(args, 'hostPath'),
      name: optionalStr(args, 'mountName'),
      readOnly: opts.ro === true,
    });
    const { mountTarget } = await toolkit.getSettings();
    ctx.print(
      mount,
      () =>
        `${mount.hostPath} -> ${mount.agent}:${mountTarget}/${mount.name} (${mount.readOnly ? 'ro' : 'rw'})`,
    );
    return 0;
  },
});
