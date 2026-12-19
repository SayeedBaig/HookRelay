import http from 'http';
import {
  isBlockedIp,
  isBlockedIpv4,
  isBlockedIpv6,
  isBlockedHostname,
  parseAndValidateDestinationUrl,
  resolveAndValidateUrl,
  sendPinnedRequest,
  safeHttpRequest,
  SsrfError,
} from '../utils/ssrf.js';

function startLocalServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('SSRF Protection Utility', () => {
  describe('IPv4 blocking', () => {
    it.each([
      '0.0.0.0',
      '0.1.2.3',
      '10.0.0.1',
      '10.255.255.254',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.0.0.1',
      '192.0.2.1',
      '192.168.0.1',
      '192.168.1.50',
      '198.18.0.1',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
    ])('blocks private/reserved/metadata IPv4 %s', (ip) => {
      expect(isBlockedIpv4(ip)).toBe(true);
      expect(isBlockedIp(ip)).toBe(true);
    });

    it.each(['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.32.0.1', '192.169.0.1'])(
      'allows public IPv4 %s',
      (ip) => {
        expect(isBlockedIpv4(ip)).toBe(false);
        expect(isBlockedIp(ip)).toBe(false);
      }
    );
  });

  describe('IPv6 blocking', () => {
    it.each([
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:10.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:192.168.1.1',
      '64:ff9b::127.0.0.1',
      '2002:7f00:1::',
      '2001:db8::1',
      'fe80::1%eth0',
    ])('blocks loopback/private/mapped/reserved IPv6 %s', (ip) => {
      expect(isBlockedIpv6(ip)).toBe(true);
      expect(isBlockedIp(ip)).toBe(true);
    });

    it.each(['2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888', '::ffff:93.184.216.34'])(
      'allows public IPv6 %s',
      (ip) => {
        expect(isBlockedIpv6(ip)).toBe(false);
        expect(isBlockedIp(ip)).toBe(false);
      }
    );
  });

  describe('Hostname and URL validation', () => {
    it.each([
      'localhost',
      'LOCALHOST.',
      'sub.localhost',
      'metadata.google.internal',
      'service.internal',
      'printer.local',
      'router.home.arpa',
    ])('blocks internal hostname %s', (hostname) => {
      expect(isBlockedHostname(hostname)).toBe(true);
    });

    it.each([
      'ftp://example.com/hook',
      'javascript:alert(1)',
      'https://user:pass@example.com/hook',
      'http://localhost:5000/internal',
      'http://127.0.0.1:8080/admin',
      'http://2130706433/admin', // decimal 127.0.0.1
      'http://0x7f000001/admin', // hex 127.0.0.1
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:8080/admin',
      'http://[::ffff:127.0.0.1]/admin',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://10.0.0.5/internal',
      'http://192.168.1.10/internal',
      'not-a-valid-url',
    ])('rejects unsafe or invalid destination URL: %s', (url) => {
      const result = parseAndValidateDestinationUrl(url);
      expect(result.valid).toBe(false);
    });

    it('accepts valid public http and https URLs', () => {
      expect(parseAndValidateDestinationUrl('https://hooks.example.com/webhook').valid).toBe(true);
      expect(parseAndValidateDestinationUrl('http://93.184.216.34:8080/hook').valid).toBe(true);
    });
  });

  describe('DNS resolution and rebinding protection', () => {
    it('rejects when ANY resolved DNS record is private or loopback', async () => {
      const mixedLookup = async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ];

      await expect(
        resolveAndValidateUrl('https://mixed.example.com/hook', { lookup: mixedLookup })
      ).rejects.toBeInstanceOf(SsrfError);
    });

    it('rejects when DNS resolves to an IPv4-mapped IPv6 private address', async () => {
      const mappedLookup = async () => [{ address: '::ffff:169.254.169.254', family: 6 }];

      await expect(
        resolveAndValidateUrl('https://rebind.example.com/hook', { lookup: mappedLookup })
      ).rejects.toBeInstanceOf(SsrfError);
    });

    it('rejects DNS failures cleanly with SsrfError', async () => {
      const failingLookup = async () => {
        throw new Error('ENOTFOUND');
      };

      await expect(
        resolveAndValidateUrl('https://missing.example.com/hook', { lookup: failingLookup })
      ).rejects.toMatchObject({ code: 'DNS_FAILURE' });
    });

    it('pins the validated IP so a second DNS lookup (rebinding) is never performed', async () => {
      let receivedHost = null;
      const { server, port } = await startLocalServer((req, res) => {
        receivedHost = req.headers.host;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ pinned: true }));
      });

      try {
        // Test sendPinnedRequest directly: even with a hostname that would resolve differently,
        // the socket connects strictly to the pinned address with Host preserved.
        const response = await sendPinnedRequest({
          url: `http://rebind-target.example.com:${port}/hook`,
          hostname: 'rebind-target.example.com',
          address: '127.0.0.1',
          family: 4,
          body: '{"test":true}',
          headers: { 'Content-Type': 'application/json' },
          timeoutMs: 2000,
        });

        expect(response.ok).toBe(true);
        expect(response.httpStatus).toBe(200);
        expect(receivedHost).toBe(`rebind-target.example.com:${port}`);

        // Verify safeHttpRequest itself invokes lookup EXACTLY once and rejects a rebind attempt.
        let lookupCalls = 0;
        const rebindingLookup = async () => {
          lookupCalls += 1;
          if (lookupCalls === 1) {
            return [{ address: '127.0.0.1', family: 4 }];
          }
          return [{ address: '93.184.216.34', family: 4 }];
        };

        await expect(
          safeHttpRequest({
            url: `http://evil-rebind.example.com:${port}/hook`,
            body: '{}',
            lookup: rebindingLookup,
          })
        ).rejects.toBeInstanceOf(SsrfError);
        expect(lookupCalls).toBe(1);
      } finally {
        await closeServer(server);
      }
    });
  });

  describe('Redirect blocking and timeouts', () => {
    it('blocks 3xx HTTP redirects without following Location', async () => {
      let targetHit = false;
      const { server, port } = await startLocalServer((req, res) => {
        if (req.url === '/redirect') {
          res.writeHead(302, { Location: `http://127.0.0.1:${port}/target` });
          res.end();
          return;
        }
        targetHit = true;
        res.writeHead(200);
        res.end('should never reach');
      });

      try {
        const result = await sendPinnedRequest({
          url: `http://redirect.example.com:${port}/redirect`,
          hostname: 'redirect.example.com',
          address: '127.0.0.1',
          family: 4,
          body: '{"hello":"world"}',
          timeoutMs: 2000,
        });

        expect(result.ok).toBe(false);
        expect(result.httpStatus).toBe(302);
        expect(result.errorMessage).toMatch(/redirect/i);
        expect(targetHit).toBe(false);
      } finally {
        await closeServer(server);
      }
    });

    it('enforces request timeout on slow responses', async () => {
      const { server, port } = await startLocalServer((req, res) => {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200);
            res.end('too late');
          }
        }, 500);
      });

      try {
        const start = Date.now();
        const result = await sendPinnedRequest({
          url: `http://slow.example.com:${port}/hook`,
          hostname: 'slow.example.com',
          address: '127.0.0.1',
          family: 4,
          body: '{}',
          timeoutMs: 120,
        });
        const elapsed = Date.now() - start;

        expect(result.ok).toBe(false);
        expect(result.httpStatus).toBeNull();
        expect(result.errorMessage).toMatch(/timed out/i);
        expect(elapsed).toBeLessThan(450);
      } finally {
        await closeServer(server);
      }
    });
  });
});
