import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type https from 'node:https';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  createPinnedLookup,
  createWebDavProxyHandler,
  resolveProxyTarget,
  validateProxyTargetUrl,
  type DnsLookupAllFn,
  type ProxyHttpRequestFn,
  type WebDavProxyHandlerOptions,
} from '../server/webdavProxy.ts';

interface StartedHttpServer {
  server: http.Server;
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startHttpServer(
  handler: http.RequestListener
): Promise<StartedHttpServer> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const port = addr.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    server,
    port,
    baseUrl,
    close: async () => {
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

async function startProxyTestApp(
  isProd: boolean,
  options: WebDavProxyHandlerOptions = {}
): Promise<StartedHttpServer> {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.post('/api/sync/webdav-proxy', createWebDavProxyHandler(isProd, options));
  return startHttpServer(app);
}

describe('WebDAV proxy streaming size limit & DNS pinning', () => {
  it('forwards normal 200 responses with Cache-Control: no-store and allowlisted headers only', async () => {
    const upstream = await startHttpServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: 'https://example.com/other' });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        ETag: '"abc123"',
        DAV: '1, 2',
        'X-Internal-Secret': 'should-not-leak',
      });
      res.end('# Hello WebDAV');
    });

    const proxy = await startProxyTestApp(false, { allowInsecureDev: true });

    try {
      const okRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${upstream.baseUrl}/note.md`,
          method: 'GET',
        }),
      });

      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('cache-control'), 'no-store');
      const payload = (await okRes.json()) as {
        status: number;
        headers: Record<string, string>;
        body: string;
      };
      assert.equal(payload.status, 200);
      assert.equal(payload.body, '# Hello WebDAV');
      assert.equal(payload.headers.etag, '"abc123"');
      assert.equal(payload.headers.dav, '1, 2');
      assert.equal(payload.headers['x-internal-secret'], undefined);

      // 3xx redirects must not be followed automatically
      const redirectRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${upstream.baseUrl}/redirect`,
          method: 'GET',
        }),
      });

      assert.equal(redirectRes.status, 200);
      const redirectPayload = (await redirectRes.json()) as {
        status: number;
        headers: Record<string, string>;
      };
      assert.equal(redirectPayload.status, 302);
      assert.equal(redirectPayload.headers.location, 'https://example.com/other');
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('aborts immediately and returns 413 when Content-Length exceeds maxResponseBytes', async () => {
    const maxResponseBytes = 4096;
    let bodyFullySent = false;

    const upstream = await startHttpServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(maxResponseBytes * 100),
      });
      res.flushHeaders();
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          bodyFullySent = true;
          res.end(Buffer.alloc(maxResponseBytes * 100, 0x61));
        }
      }, 200);
      res.on('close', () => {
        clearTimeout(timer);
      });
    });

    const proxy = await startProxyTestApp(false, {
      allowInsecureDev: true,
      maxResponseBytes,
    });

    try {
      const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${upstream.baseUrl}/too-large-header`,
          method: 'GET',
        }),
      });

      assert.equal(res.status, 413);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, '远端响应体积超过 10MB 上限');
      assert.equal(bodyFullySent, false);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('streams chunked response without Content-Length and aborts with 413 as soon as limit is exceeded', async () => {
    const maxResponseBytes = 4096;
    let chunksWritten = 0;
    let upstreamClosedEarly = false;

    const upstream = await startHttpServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
      });

      const chunk = Buffer.alloc(1024, 0x78); // 1 KiB per chunk
      const interval = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          clearInterval(interval);
          return;
        }
        chunksWritten += 1;
        res.write(chunk);
        if (chunksWritten >= 100) {
          clearInterval(interval);
          res.end();
        }
      }, 5);

      res.on('close', () => {
        clearInterval(interval);
        if (chunksWritten < 100) {
          upstreamClosedEarly = true;
        }
      });
    });

    const proxy = await startProxyTestApp(false, {
      allowInsecureDev: true,
      maxResponseBytes,
    });

    try {
      const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${upstream.baseUrl}/chunked-huge`,
          method: 'GET',
        }),
      });

      assert.equal(res.status, 413);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const data = (await res.json()) as { error: string };
      assert.equal(data.error, '远端响应体积超过 10MB 上限');

      // Allow socket close event to propagate to upstream server
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(upstreamClosedEarly, true);
      assert.ok(chunksWritten < 50, `Expected early abort, but wrote ${chunksWritten} chunks`);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('returns 504 on upstream timeout without confusing it with 413', async () => {
    const upstream = await startHttpServer((_req, _res) => {
      // Intentionally hang without sending response headers or body
    });

    const proxy = await startProxyTestApp(false, {
      allowInsecureDev: true,
      timeoutMs: 120,
    });

    try {
      const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${upstream.baseUrl}/hang`,
          method: 'GET',
        }),
      });

      assert.equal(res.status, 504);
      const data = (await res.json()) as { error: string };
      assert.match(data.error, /超时/);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('blocks private network IPs and cloud metadata 169.254.169.254 with 403', async () => {
    const dnsLookup: DnsLookupAllFn = async (hostname) => {
      if (hostname === 'metadata-alias.example.com') {
        return [{ address: '169.254.169.254', family: 4 }];
      }
      if (hostname === 'mixed-private.example.com') {
        return [
          { address: '93.184.216.34', family: 4 },
          { address: '10.0.0.8', family: 4 },
        ];
      }
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const proxy = await startProxyTestApp(true, { dnsLookup });

    try {
      const blockedUrls = [
        'https://169.254.169.254/latest/meta-data/',
        'https://127.0.0.1/dav',
        'https://10.0.0.1/dav',
        'https://192.168.1.10/dav',
        'https://[::1]/dav',
        'https://metadata-alias.example.com/dav',
        'https://mixed-private.example.com/dav',
      ];

      for (const blockedUrl of blockedUrls) {
        const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: blockedUrl, method: 'GET' }),
        });
        assert.equal(res.status, 403, `Expected 403 for ${blockedUrl}, got ${res.status}`);
      }
    } finally {
      await proxy.close();
    }
  });

  it('pins first validated DNS IP on DNS rebinding, preserves Host/SNI, and never triggers second lookup', async () => {
    let lookupCalls = 0;
    const rebindingDnsLookup: DnsLookupAllFn = async (_hostname, _opts) => {
      lookupCalls += 1;
      if (lookupCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      // Simulated attacker DNS rebinding on second lookup
      return [{ address: '169.254.169.254', family: 4 }];
    };

    const captured: {
      url: URL | null;
      options: https.RequestOptions | null;
      allResult: unknown;
      singleAddress: unknown;
      singleFamily: number | undefined;
    } = {
      url: null,
      options: null,
      allResult: null,
      singleAddress: null,
      singleFamily: undefined,
    };

    const fakeHttpsRequest: ProxyHttpRequestFn = (url, opts, callback) => {
      captured.url = url;
      captured.options = opts;

      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => req;
      req.end = (() => {
        // Invoke the pinned lookup callback in both Node 22 { all: true } and single-address modes
        const lookupFn = opts.lookup;
        assert.ok(typeof lookupFn === 'function', 'Expected pinned lookup function');

        lookupFn(url.hostname, { all: true }, (errAll, addrs) => {
          assert.equal(errAll, null);
          captured.allResult = addrs;

          lookupFn(url.hostname, {}, (errSingle, addr, fam) => {
            assert.equal(errSingle, null);
            captured.singleAddress = addr;
            captured.singleFamily = fam;

            const fakeRes = new EventEmitter() as http.IncomingMessage;
            fakeRes.statusCode = 200;
            fakeRes.statusMessage = 'OK';
            fakeRes.headers = { 'content-type': 'text/plain' };
            fakeRes.destroy = () => fakeRes;

            callback(fakeRes);
            fakeRes.emit('data', Buffer.from('pinned-ok'));
            fakeRes.emit('end');
          });
        });
        return req;
      }) as http.ClientRequest['end'];

      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup: rebindingDnsLookup,
      httpsRequest: fakeHttpsRequest,
    });

    try {
      const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://rebind.example.com/dav/file.md',
          method: 'GET',
        }),
      });

      assert.equal(res.status, 200);
      const data = (await res.json()) as { status: number; body: string };
      assert.equal(data.status, 200);
      assert.equal(data.body, 'pinned-ok');

      // DNS lookup must only happen once (during resolveProxyTarget)
      assert.equal(lookupCalls, 1);
      assert.equal(captured.url?.hostname, 'rebind.example.com');
      assert.equal(captured.options?.servername, 'rebind.example.com');
      assert.deepEqual(captured.allResult, [{ address: '93.184.216.34', family: 4 }]);
      assert.equal(captured.singleAddress, '93.184.216.34');
      assert.equal(captured.singleFamily, 4);
    } finally {
      await proxy.close();
    }
  });

  it('connects over real Node 22 http.request using createPinnedLookup without OS DNS and preserves Host header', async () => {
    let observedHostHeader: string | undefined;
    const upstream = await startHttpServer((req, res) => {
      observedHostHeader = req.headers.host;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('connected-via-pinned-ip');
    });

    try {
      const targetUrl = new URL(`http://unresolvable-rebind.invalid:${upstream.port}/test`);
      const body = await new Promise<string>((resolve, reject) => {
        const req = http.request(
          targetUrl,
          {
            method: 'GET',
            agent: false,
            lookup: createPinnedLookup([{ address: '127.0.0.1', family: 4 }]),
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
            res.on('error', reject);
          }
        );
        req.on('error', reject);
        req.end();
      });

      assert.equal(body, 'connected-via-pinned-ip');
      assert.equal(observedHostHeader, `unresolvable-rebind.invalid:${upstream.port}`);
    } finally {
      await upstream.close();
    }
  });

  it('keeps validateProxyTargetUrl backward-compatible and skips DNS/SNI for public IPv6 literals', async () => {
    let dnsCalled = false;
    const dnsLookup: DnsLookupAllFn = async () => {
      dnsCalled = true;
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const resolved = await resolveProxyTarget('https://[2606:4700:4700::1111]/dav', {
      dnsLookup,
    });
    assert.equal(dnsCalled, false);
    assert.equal(resolved.url.hostname, '[2606:4700:4700::1111]');
    assert.deepEqual(resolved.pinnedAddresses, []);

    const validatedUrl = await validateProxyTargetUrl('https://dav.example.com/root', {
      dnsLookup,
    });
    assert.equal(dnsCalled, true);
    assert.equal(validatedUrl.hostname, 'dav.example.com');
  });
});
