import { defineCommand, list, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'web-allow'],
  summary: 'Add domains to the web allowlist of an agent (no restart)',
  description:
    'PATTERN is a shell pattern. "*.example.com" does not match "example.com": add the two if necessary.\n' +
    'Only clients that use the HTTP(S)_PROXY variables go through the proxy. HTTPS uses port 443 only.\n' +
    'Package managers need their mirrors too, for example dl-cdn.alpinelinux.org (apk), deb.debian.org (apt), ' +
    'pypi.org and files.pythonhosted.org (pip), registry.npmjs.org (npm). A refused domain gives "403 Filtered".',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'patterns', variadic: true },
  ],
  examples: ["agent-manager net web-allow hermes api.anthropic.com openrouter.ai '*.github.com' github.com"],
  async run(ctx, args) {
    const web = await ctx.toolkit().allowWeb({ agent: str(args, 'agent'), patterns: list(args, 'patterns') });
    ctx.print(web, () => `Web allowlist of ${str(args, 'agent')}: ${web.join(', ')}`);
    return 0;
  },
});
