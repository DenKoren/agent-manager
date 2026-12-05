import { describe, expect, it } from 'vitest';
import { SandboxErrorCode } from '../errors.js';
import { expectSandboxError, type OracleSuite } from './support.js';

/** Properties of network isolation and network grants. */
export function networkProperties(s: OracleSuite): void {
  describe('network', () => {
    /** A new agent has no network access: no host services and no web domains. */
    it('a new agent cannot reach host services or the web', async () => {
      const h = s.harness();
      const agent = await s.agent('net-default');
      const service = await h.startHostService('pong');
      const probe = await h.startWorkload(agent);

      expect(await probe.tcpRequest('host', service.port)).toBeNull();
      if (h.web) {
        expect(await probe.webReachable(h.web.allowed)).toBe(false);
        expect(await probe.webReachable(h.web.denied)).toBe(false);
      }
    });

    /**
     * A running workload gets access to one host port without a restart. It
     * reaches the service at alias:port. After "deny", it cannot reach it.
     */
    it('a port grant gives access at once, and deny removes it at once', async () => {
      const h = s.harness();
      const agent = await s.agent('net-port');
      const service = await h.startHostService('pong');
      const probe = await h.startWorkload(agent);

      const grant = await h.manager.allowPort({ agent, target: { host: 'localhost', port: service.port } });
      expect(grant).toMatchObject({ alias: 'host', port: service.port });
      expect(await probe.tcpRequest('host', service.port)).toBe('pong');

      await h.manager.denyPort({ agent, alias: 'host', port: service.port });
      expect(await probe.tcpRequest('host', service.port)).toBeNull();
    });

    /** The workload can use an alias and a port that are different from the target. */
    it('a port grant can use a different alias and port', async () => {
      const h = s.harness();
      const agent = await s.agent('net-alias');
      const service = await h.startHostService('pong');
      const probe = await h.startWorkload(agent);

      await h.manager.allowPort({
        agent,
        target: { host: 'localhost', port: service.port },
        alias: 'svc',
        port: 4000,
      });
      expect(await probe.tcpRequest('svc', 4000)).toBe('pong');
    });

    /** Removing one grant does not change the other grants. */
    it('denying one grant keeps the other grants', async () => {
      const h = s.harness();
      const agent = await s.agent('net-two');
      const a = await h.startHostService('reply-a');
      const b = await h.startHostService('reply-b');
      const probe = await h.startWorkload(agent);
      await h.manager.allowPort({ agent, target: { host: 'localhost', port: a.port }, alias: 'one' });
      await h.manager.allowPort({ agent, target: { host: 'localhost', port: b.port }, alias: 'two' });

      await h.manager.denyPort({ agent, alias: 'one' });
      expect(await probe.tcpRequest('one', a.port)).toBeNull();
      expect(await probe.tcpRequest('two', b.port)).toBe('reply-b');
      const access = await h.manager.getNetworkAccess({ agent });
      expect(access.ports.map((p) => p.alias)).toEqual(['two']);
    });

    /** Grants that collide or are not correct are refused, and they do not change the existing grants. */
    it('incorrect or colliding port grants are refused with a specific error', async () => {
      const h = s.harness();
      const agent = await s.agent('net-errors');
      const a = await h.startHostService('a');
      const b = await h.startHostService('b');
      await h.manager.allowPort({
        agent,
        target: { host: 'localhost', port: a.port },
        alias: 'svc',
        port: 5000,
      });

      await expectSandboxError(
        h.manager.allowPort({ agent, target: { host: 'localhost', port: b.port }, alias: 'svc', port: 5000 }),
        SandboxErrorCode.GrantConflict,
      );
      for (const port of [0, 70000]) {
        await expectSandboxError(
          h.manager.allowPort({ agent, target: { host: 'localhost', port } }),
          SandboxErrorCode.InvalidArgument,
        );
      }
      await expectSandboxError(
        h.manager.allowPort({ agent, target: { host: 'localhost', port: a.port }, alias: 'bad.alias' }),
        SandboxErrorCode.InvalidArgument,
      );
      await expectSandboxError(
        h.manager.denyPort({ agent, alias: 'nothing' }),
        SandboxErrorCode.GrantNotFound,
      );
      await expectSandboxError(
        h.manager.denyPort({ agent, alias: 'svc', port: 5001 }),
        SandboxErrorCode.GrantNotFound,
      );

      const access = await h.manager.getNetworkAccess({ agent });
      expect(access.ports.map((p) => [p.alias, p.port, p.target.port])).toEqual([['svc', 5000, a.port]]);
    });

    /**
     * A running workload gets access to a web domain without a restart. Other
     * domains stay refused. After "deny", the domain is refused again.
     */
    it('the web allowlist changes at once and allows only the listed domains', async (ctx) => {
      const h = s.harness();
      if (!h.web) {
        ctx.skip();
        return;
      }
      const agent = await s.agent('net-web');
      const probe = await h.startWorkload(agent);

      expect(await h.manager.allowWeb({ agent, patterns: [h.web.allowed] })).toEqual([h.web.allowed]);
      expect(await probe.webReachable(h.web.allowed)).toBe(true);
      expect(await probe.webReachable(h.web.denied)).toBe(false);

      expect(await h.manager.denyWeb({ agent, patterns: [h.web.allowed] })).toEqual([]);
      expect(await probe.webReachable(h.web.allowed)).toBe(false);
    });

    /**
     * In internet mode, the workload can reach any public web domain, but no
     * web service on the host computer, by any name of the host. After
     * internet mode is turned off, only the allowlist works again.
     */
    it('internet mode gives all web domains but not the host computer', async (ctx) => {
      const h = s.harness();
      if (!h.web || !h.hostWeb) {
        ctx.skip();
        return;
      }
      const agent = await s.agent('net-internet');
      const service = await h.hostWeb.start('host-secret');
      const probe = await h.startWorkload(agent);

      const on = await h.manager.setInternet({ agent, enabled: true });
      expect(on.internet).toBe(true);
      expect(await probe.webReachable(h.web.denied)).toBe(true);
      for (const name of h.hostWeb.names) {
        expect(await probe.httpGet(`http://${name}:${service.port}/`), `host name ${name}`).toBeNull();
      }

      const off = await h.manager.setInternet({ agent, enabled: false });
      expect(off.internet).toBe(false);
      expect(await probe.webReachable(h.web.denied)).toBe(false);
    });

    /** A port grant to the host computer still works in internet mode. */
    it('port grants work in internet mode', async (ctx) => {
      const h = s.harness();
      if (!h.hostWeb) {
        ctx.skip();
        return;
      }
      const agent = await s.agent('net-internet-port');
      const service = await h.startHostService('pong');
      const probe = await h.startWorkload(agent);
      await h.manager.setInternet({ agent, enabled: true });
      await h.manager.allowPort({ agent, target: { host: 'localhost', port: service.port } });
      expect(await probe.tcpRequest('host', service.port)).toBe('pong');
    });

    /** Web patterns that are not correct are refused. */
    it('incorrect web patterns are refused', async () => {
      const h = s.harness();
      const agent = await s.agent('net-web-errors');
      for (const pattern of ['', '-x', 'a b', 'http://x.com']) {
        await expectSandboxError(
          h.manager.allowWeb({ agent, patterns: [pattern] }),
          SandboxErrorCode.InvalidArgument,
        );
      }
    });

    /**
     * A running workload that is connected to a network can reach the services
     * on it. After "disconnect", it cannot reach them.
     */
    it('connecting a network gives access to its services, and disconnecting removes it', async (ctx) => {
      const h = s.harness();
      if (!h.networks) {
        ctx.skip();
        return;
      }
      const agent = await s.agent('net-connect');
      const network = await h.networks.create();
      const service = await h.networks.startService(network, 'from-network');
      const probe = await h.startWorkload(agent);

      expect(await probe.tcpRequest(service.host, service.port)).toBeNull();
      await h.manager.connectNetwork({ agent, network });
      expect(await probe.tcpRequest(service.host, service.port)).toBe('from-network');
      expect((await h.manager.getNetworkAccess({ agent })).networks).toEqual([network]);

      await h.manager.disconnectNetwork({ agent, network });
      expect(await probe.tcpRequest(service.host, service.port)).toBeNull();
    });
  });
}
