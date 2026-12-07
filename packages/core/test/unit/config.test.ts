import { isSandboxError } from '@agent-manager/contract';
import { describe, expect, it } from 'vitest';
import { loadConfig, resourceNames } from '../../src/index.js';

describe('configuration', () => {
  it('uses defaults and the XDG config directory', () => {
    const c = loadConfig({ XDG_CONFIG_HOME: '/cfg' });
    expect(c.stateDir).toBe('/cfg/agent-manager');
    expect(c.vmRoot).toBe('/srv/agent-manager');
    expect(c.mountTarget).toBe('/mnt/dyn');
    expect(c.prefix).toBe('agm');
  });

  it('reads environment variables', () => {
    const c = loadConfig({
      AGENT_MANAGER_STATE_DIR: '/s',
      AGENT_MANAGER_VM_ROOT: '/srv/x',
      AGENT_MANAGER_MOUNT_TARGET: '/work',
      AGENT_MANAGER_PREFIX: 'ab',
    });
    expect([c.stateDir, c.vmRoot, c.mountTarget, c.prefix]).toEqual(['/s', '/srv/x', '/work', 'ab']);
  });

  it('refuses unsafe paths and prefixes', () => {
    for (const env of [
      { AGENT_MANAGER_VM_ROOT: '/' },
      { AGENT_MANAGER_VM_ROOT: '/srv/../etc' },
      { AGENT_MANAGER_MOUNT_TARGET: 'rel' },
      { AGENT_MANAGER_PREFIX: 'A!' },
    ]) {
      let error: unknown;
      try {
        loadConfig(env);
      } catch (e) {
        error = e;
      }
      expect(isSandboxError(error, 'INVALID_ARGUMENT')).toBe(true);
    }
  });

  it('names the resources of an agent with the prefix', () => {
    const names = resourceNames(loadConfig({}), 'hermes');
    expect(names).toMatchObject({
      network: 'agm-hermes',
      proxy: 'agm-hermes-proxy',
      proxyAlias: 'agm-proxy',
      zone: '/srv/agent-manager/hermes',
    });
    expect(names.forwarder('db')).toBe('agm-hermes-fwd-db');
  });

  it('refuses a mount target that the workload uses', () => {
    for (const target of ['/', '/root', '/workspace/', '/etc']) {
      expect(() => loadConfig({ AGENT_MANAGER_MOUNT_TARGET: target })).toThrow(/cannot be|incorrect/);
    }
    expect(loadConfig({ AGENT_MANAGER_MOUNT_TARGET: '/mnt/agents' }).mountTarget).toBe('/mnt/agents');
  });
});
