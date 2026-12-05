import { isSandboxError } from '@agent-manager/contract';
import { describe, expect, it } from 'vitest';
import {
  assertAgentName,
  assertAlias,
  assertHost,
  assertMountName,
  assertWebPattern,
  parseAliasPort,
  parsePort,
  parseTarget,
} from '../../src/index.js';

function invalid(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch (error) {
    return isSandboxError(error, 'INVALID_ARGUMENT');
  }
}

describe('validation', () => {
  it('accepts Docker container names and refuses others', () => {
    for (const ok of ['hermes', 'a1', 'my_agent.v2-x']) expect(assertAgentName(ok)).toBe(ok);
    for (const bad of ['', '-x', '.x', 'a b', 'a/b', '../x'])
      expect(invalid(() => assertAgentName(bad))).toBe(true);
  });

  it('accepts mount names with spaces and Unicode, but not slashes or a leading dot', () => {
    for (const ok of ['docs', 'Тест dir', 'a.b']) expect(assertMountName(ok)).toBe(ok);
    for (const bad of ['', '.hidden', 'a/b', 'a\tb', '..'])
      expect(invalid(() => assertMountName(bad))).toBe(true);
  });

  it('accepts one-label lowercase aliases only', () => {
    expect(assertAlias('db-1')).toBe('db-1');
    for (const bad of ['', 'Db', 'a.b', '-a', 'a-']) expect(invalid(() => assertAlias(bad))).toBe(true);
  });

  it('refuses hosts that could change socat addresses or labels', () => {
    expect(assertHost('api.example.com')).toBe('api.example.com');
    for (const bad of ['a b', 'x,fork', '[::1]', 'a:b']) expect(invalid(() => assertHost(bad))).toBe(true);
  });

  it('lowercases web patterns and refuses a leading dash', () => {
    expect(assertWebPattern('*.GitHub.com')).toBe('*.github.com');
    for (const bad of ['', '-x', 'http://x', 'a b']) expect(invalid(() => assertWebPattern(bad))).toBe(true);
  });

  it('parses targets and ports, and refuses leading zeros', () => {
    expect(parseTarget('localhost:5432')).toEqual({ host: 'localhost', port: 5432 });
    expect(parsePort('80')).toBe(80);
    for (const bad of ['080', '0', '65536', 'x']) expect(invalid(() => parsePort(bad))).toBe(true);
    expect(invalid(() => parseTarget('nohost'))).toBe(true);
  });

  it('parses ALIAS and ALIAS:PORT', () => {
    expect(parseAliasPort('db')).toEqual({ alias: 'db' });
    expect(parseAliasPort('db:5432')).toEqual({ alias: 'db', port: 5432 });
  });
});
