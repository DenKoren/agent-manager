import { completionScript, SHELLS, type Shell } from '../completion/scripts.js';
import { defineCommand, str } from '../spec.js';

export default defineCommand({
  path: ['completion'],
  summary: 'Print the shell completion script',
  description:
    'bash: add  eval "$(agent-manager completion bash)"  to ~/.bashrc\n' +
    'zsh:  add  source <(agent-manager completion zsh)  to ~/.zshrc, after compinit\n' +
    'fish: run  agent-manager completion fish > ~/.config/fish/completions/agent-manager.fish',
  args: [{ name: 'shell', complete: SHELLS }],
  async run(ctx, args) {
    ctx.output.stdout(completionScript(str(args, 'shell') as Shell));
    return 0;
  },
});
