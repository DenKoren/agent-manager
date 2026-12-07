import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commands, groups } from '../src/commands/index.js';
import { type CompletionSource, complete, renderCompletion } from '../src/completion/engine.js';
import { completionScript } from '../src/completion/scripts.js';

const source: CompletionSource = {
  agents: async () => ['hermes', 'helper'],
  mounts: async (agent) => (agent === 'hermes' ? ['docs', 'work'] : []),
  aliases: async () => ['host', 'host:5432'],
  networks: async () => ['bridge', 'devnet'],
  webPatterns: async () => ['example.com'],
};

const values = async (...words: string[]) =>
  (await complete(commands, groups, words, source)).candidates.map((c) => c.value);

describe('completion engine', () => {
  it('completes top-level commands and groups', async () => {
    const top = await values('');
    for (const name of [
      'start',
      'stop',
      'status',
      'ls',
      'run',
      'agents',
      'mounts',
      'net',
      'guide',
      'completion',
    ]) {
      expect(top).toContain(name);
    }
    for (const gone of ['add', 'rm', 'prepare']) expect(top).not.toContain(gone);
    expect(await values('st')).toEqual(['start', 'stop', 'status']);
  });

  it('completes subcommands of a group and of its alias', async () => {
    expect(await values('agents', '')).toEqual(['list', 'show', 'create', 'prepare', 'set', 'delete']);
    expect(await values('agent', 'cr')).toEqual(['create']);
    expect(await values('agent', 'create', '')).toEqual(['custom', 'hermes', 'hermes-desktop']);
    expect(await values('mount', '')).toEqual(['add', 'rm', 'ls']);
    expect(await values('net', 'web')).toEqual(['web-allow', 'web-deny']);
  });

  it('completes agent names, and mount names of that agent', async () => {
    expect(await values('mount', 'add', 'he')).toEqual(['hermes', 'helper']);
    expect(await values('mount', 'rm', 'hermes', '')).toEqual(['docs', 'work']);
    expect(await values('mount', 'rm', '--force', 'hermes', 'd')).toEqual(['docs']);
  });

  it('asks the shell for directories for a host path', async () => {
    expect((await complete(commands, groups, ['mount', 'add', 'hermes', ''], source)).directive).toBe(
      'directories',
    );
    expect(
      (await complete(commands, groups, ['mount', 'add', '--ro', 'hermes', '~/w'], source)).directive,
    ).toBe('directories');
  });

  it('completes options and option values', async () => {
    expect(await values('net', 'allow', '--')).toEqual(['--as', '--port', '--network', '--help']);
    expect(await values('net', 'allow', '--network', '')).toEqual(['bridge', 'devnet']);
    expect(await values('net', 'allow', '-n', 'dev')).toEqual(['devnet']);
    expect(await values('net', 'deny', 'hermes', 'host:')).toEqual(['host:5432']);
    expect(await values('--j')).toEqual(['--json']);
  });

  it('gives a variadic argument the same completion each time', async () => {
    expect(await values('net', 'web-deny', 'hermes', 'x.com', '')).toEqual(['example.com']);
  });

  it('completes files for docker arguments after the agent of "run"', async () => {
    expect(await values('run', '')).toEqual(['hermes', 'helper']);
    expect((await complete(commands, groups, ['run', 'hermes', '-d', ''], source)).directive).toBe('files');
  });

  it('gives no candidates when the source fails', async () => {
    const failing = { ...source, agents: async () => Promise.reject(new Error('no docker')) };
    expect((await complete(commands, groups, ['status', ''], failing)).candidates).toEqual([]);
  });

  it('renders "value TAB description" lines and the directive', () => {
    expect(
      renderCompletion({ candidates: [{ value: 'a', description: 'x' }, { value: 'b' }], directive: 'none' }),
    ).toBe('a\tx\nb\n:none\n');
  });
});

describe('completion scripts', () => {
  it('the bash script has correct syntax', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agm-bash-'));
    try {
      const file = join(dir, 'c.bash');
      writeFileSync(file, completionScript('bash'));
      execFileSync('bash', ['-n', file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!has('zsh'))('the zsh script has correct syntax', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agm-zsh-'));
    try {
      const file = join(dir, 'c.zsh');
      writeFileSync(file, completionScript('zsh'));
      execFileSync('zsh', ['-n', file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!has('fish'))('the fish script has correct syntax', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agm-fish-'));
    try {
      const file = join(dir, 'c.fish');
      writeFileSync(file, completionScript('fish'));
      execFileSync('fish', ['--no-execute', file]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function has(shell: string): boolean {
  try {
    execFileSync(shell, ['--version']);
    return true;
  } catch {
    return false;
  }
}
