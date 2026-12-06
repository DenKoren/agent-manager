import { type Guide, guideTopics } from '@agent-manager/core';
import { table } from '../format.js';
import { type Output, paint } from '../output.js';
import { defineCommand, optionalStr } from '../spec.js';

const OVERRIDE = 'docker-compose.override.yml';

function renderGuide(output: Output, guide: Guide): string {
  const lines = [paint(output, 'bold', guide.title), ''];
  for (const section of guide.sections) {
    lines.push(paint(output, 'bold', section.heading));
    for (const line of section.body.split('\n')) {
      lines.push(line.startsWith('$ ') ? `  ${paint(output, 'cyan', line)}` : `  ${line}`);
    }
    lines.push('');
  }
  for (const [name, content] of Object.entries(guide.files)) {
    lines.push(paint(output, 'bold', `File: ${name}`));
    lines.push(
      ...content
        .trimEnd()
        .split('\n')
        .map((l) => `  ${paint(output, 'gray', l)}`),
      '',
    );
  }
  return lines.join('\n').trimEnd();
}

export default defineCommand({
  path: ['guide'],
  summary: 'Show how to run a workload (for example, hermes) in a sandbox',
  description:
    'Without TOPIC, list the guides. With TOPIC, print the steps with the real names of the agent: ' +
    'network, drop zone and proxy. The agent does not need to exist.\n' +
    'With --override, print only the Docker Compose override file, so that you can save it.',
  args: [{ name: 'topic', required: false, complete: guideTopics }],
  options: [
    {
      flags: '-a, --agent <name>',
      description: 'agent name (default: the default of the guide)',
      complete: 'agent',
    },
    { flags: '--override', description: `print only the ${OVERRIDE} file` },
  ],
  examples: [
    'agent-manager guide',
    'agent-manager guide hermes',
    `agent-manager guide hermes --override > ${OVERRIDE}`,
  ],
  async run(ctx, args, opts) {
    const toolkit = ctx.toolkit();
    const topic = optionalStr(args, 'topic');
    if (!topic) {
      const list = await toolkit.listGuides();
      ctx.print(
        list,
        () =>
          `${table(
            ctx.output,
            ['TOPIC', 'GUIDE'],
            list.map((g) => [g.topic, g.summary]),
          )}\n\nShow one: agent-manager guide TOPIC`,
      );
      return 0;
    }
    const agent = typeof opts.agent === 'string' ? opts.agent : undefined;
    const guide = await toolkit.getGuide({ topic, agent });
    if (opts.override === true) {
      const file = guide.files[OVERRIDE];
      if (!file) {
        ctx.output.stderr(`${paint(ctx.output, 'red', 'error:')} guide '${topic}' has no ${OVERRIDE}\n`);
        return 1;
      }
      ctx.output.stdout(file);
      return 0;
    }
    ctx.print(guide, () => renderGuide(ctx.output, guide));
    return 0;
  },
});
