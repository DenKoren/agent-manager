import { defineCommand, optionalStr, str } from '../spec.js';

export default defineCommand({
  path: ['add'],
  summary: 'Attach a host directory to an agent (no restart)',
  description:
    'Attach HOST_PATH to the agent. In the workload, it is at <drop zone>/MOUNT_NAME.\n' +
    'The default MOUNT_NAME is the last part of HOST_PATH. The mount is saved and "prepare" restores it.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'hostPath', complete: 'directory' },
    { name: 'mountName', required: false },
  ],
  options: [{ flags: '-r, --ro', description: 'attach as read-only' }],
  examples: ['agent-manager add hermes ~/work/project', 'agent-manager add --ro hermes ~/work/docs refs'],
  async run(ctx, args, opts) {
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
