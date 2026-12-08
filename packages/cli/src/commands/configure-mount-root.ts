import { formatMountTarget } from '../format.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['configure', 'in-container-mount-root'],
  summary: 'Change where the drop zone appears in the workload container',
  description:
    'Set the path in the workload where the drop zone of the agent appears, so that a mount is at ' +
    '<root>/<name>. The default is /mnt/dyn, and /workspace/dyn for the sandboxes of Hermes ' +
    'Desktop (Hermes mounts its own directories at /root and /workspace).\n' +
    'The setting is saved for the agent and applies to containers that are made after the change: ' +
    'an existing container keeps the mounts it was made with, so remove it to use the new path.\n' +
    'The directories of the workload (/root, /etc, /usr, /tmp, ...) and /workspace are refused. ' +
    'An empty value removes the setting, so the default of the type (or of the tool) applies again.',
  args: [
    { name: 'agent', complete: 'agent' },
    {
      name: 'root',
      description: 'the directory in the container, for example /workspace/dyn (empty: use the default)',
    },
  ],
  examples: [
    'agent-manager configure in-container-mount-root hermes-desktop /workspace/dyn',
    'agent-manager configure in-container-mount-root box /data/dyn',
    "agent-manager configure in-container-mount-root box ''      # the default again",
  ],
  async run(ctx, args) {
    const result = await ctx.toolkit().setMountTarget({
      agent: str(args, 'agent'),
      root: str(args, 'root'),
    });
    ctx.print(result, () => formatMountTarget(ctx.output, result));
    return 0;
  },
});
