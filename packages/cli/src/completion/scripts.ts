/**
 * Shell completion scripts. They call "agent-manager __complete -- WORDS..." and show
 * the result. The last output line is the directive: ":none", ":files" or
 * ":directories".
 */

export const SHELLS = ['bash', 'zsh', 'fish'] as const;
export type Shell = (typeof SHELLS)[number];

function bash(program: string): string {
  const fn = `_${program.replace(/[^A-Za-z0-9_]/g, '_')}_complete`;
  return `# bash completion for ${program}. Add to ~/.bashrc:  eval "$(${program} completion bash)"
${fn}() {
  local cur words cword
  if declare -F _get_comp_words_by_ref >/dev/null 2>&1; then
    _get_comp_words_by_ref -n =: cur words cword
  else
    cur="\${COMP_WORDS[COMP_CWORD]}"
    words=("\${COMP_WORDS[@]}")
    cword=$COMP_CWORD
  fi
  local IFS=$'\\n'
  local out
  out=($(${program} __complete -- "\${words[@]:1:cword}" 2>/dev/null))
  local n=\${#out[@]}
  [ "$n" -gt 0 ] || return 0
  local directive="\${out[$((n - 1))]}"
  unset "out[$((n - 1))]"
  COMPREPLY=()
  case "$directive" in
    :directories) COMPREPLY=($(compgen -d -- "$cur")) ;;
    :files) COMPREPLY=($(compgen -f -- "$cur")) ;;
    *)
      local c
      for c in "\${out[@]}"; do COMPREPLY+=("\${c%%$'\\t'*}"); done
      ;;
  esac
  if declare -F __ltrim_colon_completions >/dev/null 2>&1; then
    __ltrim_colon_completions "$cur"
  fi
}
complete -F ${fn} ${program}
`;
}

function zsh(program: string): string {
  const fn = `_${program.replace(/[^A-Za-z0-9_]/g, '_')}_complete`;
  return `#compdef ${program}
# zsh completion for ${program}. Add to ~/.zshrc (after compinit):  source <(${program} completion zsh)
# Or save it as _${program} in a directory of $fpath.
${fn}() {
  local -a out values
  local directive line
  out=("\${(@f)$(${program} __complete -- "\${(@)words[2,CURRENT]}" 2>/dev/null)}")
  directive=\${out[-1]}
  [[ -n $directive ]] || return 1
  out[-1]=()
  case $directive in
    :directories) _path_files -/ ;;
    :files) _files ;;
    *)
      for line in "\${out[@]}"; do
        [[ -n $line ]] || continue
        if [[ $line == *$'\\t'* ]]; then
          values+=("\${\${line%%$'\\t'*}//:/\\\\:}:\${line#*$'\\t'}")
        else
          values+=("\${line//:/\\\\:}")
        fi
      done
      (( \${#values} )) || return 1
      _describe -t values value values
      ;;
  esac
}
if [[ \${zsh_eval_context[-1]} == loadautofunc ]]; then
  ${fn} "$@"
else
  compdef ${fn} ${program}
fi
`;
}

function fish(program: string): string {
  const fn = `__${program.replace(/[^A-Za-z0-9_]/g, '_')}_complete`;
  return `# fish completion for ${program}. Install:  ${program} completion fish > ~/.config/fish/completions/${program}.fish
function ${fn}
    set -l tokens (commandline -opc)
    set -e tokens[1]
    set -l current (commandline -ct)
    set -l out (${program} __complete -- $tokens "$current" 2>/dev/null)
    test (count $out) -gt 0; or return
    set -l directive $out[-1]
    set -e out[-1]
    switch $directive
        case :directories
            __fish_complete_directories "$current"
        case :files
            __fish_complete_path "$current"
        case '*'
            printf '%s\\n' $out
    end
end
complete -c ${program} -f -a '(${fn})'
`;
}

export function completionScript(shell: Shell, program = 'agent-manager'): string {
  switch (shell) {
    case 'bash':
      return bash(program);
    case 'zsh':
      return zsh(program);
    case 'fish':
      return fish(program);
    default:
      throw new Error(`unknown shell '${String(shell)}'. Use one of: ${SHELLS.join(', ')}`);
  }
}
