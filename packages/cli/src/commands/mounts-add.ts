import { paint } from '../output.js';
import { defineCommand, optionalStr, str } from '../spec.js';

export default defineCommand({
  path: ['mounts', 'add'],
  summary: 'Attach a host directory to an agent (no restart)',
  description:
    'Attach HOST_PATH to the agent. In the workload, it is at <drop zone>/MOUNT_NAME.\n' +
    'The default MOUNT_NAME is the last part of HOST_PATH. The mount is saved and "prepare" restores it.\n' +
    'Give the mode each time: --ro (read-only) or --rw (read-write). There is no default.\n' +
    'With --same-path, the workload also sees the directory at the same absolute path as the host ' +
    '(for ACP clients such as bb, which send host paths). It is a symbolic link to the mount: ' +
    '"realpath" in the workload shows the drop zone path.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'hostPath', complete: 'directory' },
    { name: 'mountName', required: false },
  ],
  options: [
    { flags: '-r, --ro', description: 'read-only: the workload cannot change the files' },
    { flags: '-w, --rw', description: 'read-write: the workload can change and delete the files' },
    {
      flags: '-s, --same-path',
      description: 'also show the directory at its host path in the workload (a symbolic link)',
    },
  ],
  examples: [
    'agent-manager mount add --rw hermes ~/work/project',
    'agent-manager mount add --ro hermes ~/work/docs refs',
    'agent-manager mount add --rw --same-path hermes ~/work/project',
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
      ...(opts.samePath === true ? { samePath: true } : {}),
    });
    const { mountTarget } = await toolkit.getWorkloadSetup({ name: mount.agent });
    ctx.print(
      mount,
      () =>
        `${mount.hostPath} -> ${mount.agent}:${mountTarget}/${mount.name}${mount.samePath ? ` and ${mount.hostPath}` : ''} (${mount.readOnly ? 'ro' : 'rw'})`,
    );
    return 0;
  },
});
