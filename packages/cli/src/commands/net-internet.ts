import { paint } from '../output.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['net', 'internet'],
  summary: 'Give an agent web access to the whole internet, but not to this computer (no restart)',
  description:
    'on: the web proxy permits all public domains and ports. Services on this computer and in private ' +
    'networks stay refused (a firewall in the proxy blocks them). Port grants ("net allow") still work.\n' +
    'off: only the web allowlist works again.\n' +
    'Only clients that use the HTTP(S)_PROXY variables reach the internet. Raw TCP, SSH and UDP do not.',
  args: [
    { name: 'agent', complete: 'agent' },
    { name: 'state', description: 'on or off', complete: ['on', 'off'] },
  ],
  examples: ['agent-manager net internet hermes on', 'agent-manager net internet hermes off'],
  async run(ctx, args) {
    const agent = str(args, 'agent');
    const state = str(args, 'state');
    if (state !== 'on' && state !== 'off') {
      ctx.output.stderr(
        `${paint(ctx.output, 'red', 'error:')} state must be "on" or "off", not '${state}'\n`,
      );
      return 2;
    }
    const access = await ctx.toolkit().setInternet({ agent, enabled: state === 'on' });
    ctx.print(access, () =>
      access.internet
        ? `Internet for ${agent}: ${paint(ctx.output, 'green', 'on')} (all public web domains; this computer and private networks are refused)`
        : `Internet for ${agent}: off (only the web allowlist)`,
    );
    return 0;
  },
});
