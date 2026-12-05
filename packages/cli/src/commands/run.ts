import { formatIssues } from '../format.js';
import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['run'],
  summary: 'Prepare an agent, then start a new Docker workload for it',
  description:
    'Prepare the agent (see "agent-manager agent prepare --help"), then run "docker run" with these additions:\n' +
    '--name AGENT, the drop zone mount, the sandbox network and the proxy variables.\n' +
    'All arguments after AGENT go to "docker run" without change.\n' +
    'At the start, the workload has no network access. Grant it with "agent-manager net ...".',
  args: [
    { name: 'agent', complete: 'agent' },
    {
      name: 'dockerArgs',
      required: false,
      variadic: true,
      description: 'docker run arguments: options, image, command',
    },
  ],
  passThrough: true,
  examples: ['agent-manager run hermes -d hermes-image', 'agent-manager run hermes -it --rm alpine sh'],
  async run(ctx, args) {
    const dockerArgs = list(args, 'dockerArgs');
    const detached = dockerArgs.some(
      (a) => a === '-d' || a === '--detach' || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a),
    );
    const result = await ctx
      .toolkit()
      .runAgent({ name: str(args, 'agent'), dockerArgs, interactive: !detached });
    if (result.prepare.issues.length > 0)
      ctx.output.stderr(`${formatIssues(ctx.output, result.prepare.issues)}\n`);
    ctx.print(result, () => result.output);
    return result.exitCode;
  },
});
