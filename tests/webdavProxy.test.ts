import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type https from 'node:https';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  buildPinnedAddressKey,
  createPinnedLookup,
  createWebDavProxyHandler,
  isBlockedHostname,
  isBlockedIpAddress,
  PinnedHttpAgent,
  PinnedHttpsAgent,
  resolveProxyTarget,
  SafeDnsCache,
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
  const proxyHandler = createWebDavProxyHandler(isProd, options);
  app.post('/api/sync/webdav-proxy', proxyHandler);
  const started = await startHttpServer(app);
  return {
    ...started,
    close: async () => {
      proxyHandler.close();
      await started.close();
    },
  };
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

  it('reuses Keep-Alive sockets across sequential requests and isolates pool keys by pinned IP list', async () => {
    let tcpConnections = 0;
    const upstream = await startHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('keepalive-ok');
    });
    upstream.server.on('connection', () => {
      tcpConnections += 1;
    });

    const proxy = await startProxyTestApp(false, { allowInsecureDev: true });

    try {
      for (let i = 0; i < 4; i++) {
        const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: `${upstream.baseUrl}/file-${i}.md`,
            method: 'GET',
          }),
        });
        assert.equal(res.status, 200);
        const payload = (await res.json()) as { status: number; body: string };
        assert.equal(payload.status, 200);
        assert.equal(payload.body, 'keepalive-ok');
      }

      // 连续请求同一上游应通过 Keep-Alive 复用单条 TCP 连接
      assert.equal(tcpConnections, 1);

      // 验证不同固定 IP 列表会生成不同的 Agent 连接池键，绝不跨 IP 复用旧连接
      const httpAgent = new PinnedHttpAgent({ keepAlive: true });
      const httpsAgent = new PinnedHttpsAgent({ keepAlive: true });
      try {
        const keyIp1 = buildPinnedAddressKey([{ address: '93.184.216.34', family: 4 }]);
        const keyIp2 = buildPinnedAddressKey([{ address: '198.51.100.12', family: 4 }]);
        assert.notEqual(
          httpAgent.getName({ host: 'dav.example.com', port: 80, pinnedIpKey: keyIp1 }),
          httpAgent.getName({ host: 'dav.example.com', port: 80, pinnedIpKey: keyIp2 })
        );
        assert.notEqual(
          httpsAgent.getName({
            host: 'dav.example.com',
            port: 443,
            servername: 'dav.example.com',
            pinnedIpKey: keyIp1,
          }),
          httpsAgent.getName({
            host: 'dav.example.com',
            port: 443,
            servername: 'dav.example.com',
            pinnedIpKey: keyIp2,
          })
        );
      } finally {
        httpAgent.destroy();
        httpsAgent.destroy();
      }
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('caches validated public DNS lookups for short TTL, expires cleanly, and never caches private or failed lookups', async () => {
    let currentNow = 1_000_000;
    const lookupCounts = new Map<string, number>();

    const dnsLookup: DnsLookupAllFn = async (hostname) => {
      lookupCounts.set(hostname, (lookupCounts.get(hostname) ?? 0) + 1);
      if (hostname === 'private-rebind.example.com') {
        return [{ address: '10.0.0.5', family: 4 }];
      }
      if (hostname === 'fail-dns.example.com') {
        throw new Error('ENOTFOUND');
      }
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const fakeHttpsRequest: ProxyHttpRequestFn = (_url, _opts, callback) => {
      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => req;
      req.end = (() => {
        const fakeRes = new EventEmitter() as http.IncomingMessage;
        fakeRes.statusCode = 200;
        fakeRes.statusMessage = 'OK';
        fakeRes.headers = { 'content-type': 'text/plain' };
        fakeRes.destroy = () => fakeRes;
        callback(fakeRes);
        fakeRes.emit('data', Buffer.from('ok'));
        fakeRes.emit('end');
        return req;
      }) as http.ClientRequest['end'];
      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup,
      httpsRequest: fakeHttpsRequest,
      dnsCacheTtlMs: 30_000,
      dnsCacheMaxEntries: 16,
      now: () => currentNow,
    });

    try {
      // TTL 窗口内连续请求同一公网域名，仅执行一次 DNS 查询
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://dav.example.com/file.md', method: 'GET' }),
        });
        assert.equal(res.status, 200);
      }
      assert.equal(lookupCounts.get('dav.example.com'), 1);

      // 超过 30 秒 TTL 后应失效并重新查询
      currentNow += 30_001;
      const afterExpireRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://dav.example.com/file.md', method: 'GET' }),
      });
      assert.equal(afterExpireRes.status, 200);
      assert.equal(lookupCounts.get('dav.example.com'), 2);

      // 私网拦截结果与解析错误绝不缓存，每次请求均重新触发校验
      for (let i = 0; i < 2; i++) {
        const blockedRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://private-rebind.example.com/dav', method: 'GET' }),
        });
        assert.equal(blockedRes.status, 403);

        const failedRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://fail-dns.example.com/dav', method: 'GET' }),
        });
        assert.equal(failedRes.status, 400);
      }
      assert.equal(lookupCounts.get('private-rebind.example.com'), 2);
      assert.equal(lookupCounts.get('fail-dns.example.com'), 2);

      // 直接验证 SafeDnsCache 拒绝缓存私网地址且容量受限
      const cache = new SafeDnsCache({ ttlMs: 30_000, maxEntries: 2, now: () => currentNow });
      cache.set('evil.example.com', [{ address: '169.254.169.254', family: 4 }]);
      assert.equal(cache.get('evil.example.com'), null);
      cache.set('a.example.com', [{ address: '93.184.216.34', family: 4 }]);
      cache.set('b.example.com', [{ address: '93.184.216.35', family: 4 }]);
      cache.set('c.example.com', [{ address: '93.184.216.36', family: 4 }]);
      assert.equal(cache.size, 2);
      assert.equal(cache.get('a.example.com'), null);
    } finally {
      await proxy.close();
    }
  });

  it('destroys aborted connections on 413/504 without polluting subsequent Keep-Alive requests and cleans up on close()', async () => {
    const maxResponseBytes = 2048;
    let totalConnections = 0;
    const upstream = await startHttpServer((req, res) => {
      if (req.url === '/too-big') {
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Transfer-Encoding': 'chunked' });
        res.write(Buffer.alloc(maxResponseBytes + 512, 0x61));
        return;
      }
      if (req.url === '/hang') {
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('clean-after-abort');
    });
    upstream.server.on('connection', () => {
      totalConnections += 1;
    });

    const proxy = await startProxyTestApp(false, {
      allowInsecureDev: true,
      maxResponseBytes,
      timeoutMs: 100,
    });

    try {
      const res413 = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `${upstream.baseUrl}/too-big`, method: 'GET' }),
      });
      assert.equal(res413.status, 413);

      const res504 = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `${upstream.baseUrl}/hang`, method: 'GET' }),
      });
      assert.equal(res504.status, 504);

      // 异常中止后发起正常请求应建立干净连接并成功返回 200
      const okRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `${upstream.baseUrl}/healthy`, method: 'GET' }),
      });
      assert.equal(okRes.status, 200);
      const payload = (await okRes.json()) as { status: number; body: string };
      assert.equal(payload.status, 200);
      assert.equal(payload.body, 'clean-after-abort');
      assert.ok(totalConnections >= 3, `异常连接销毁后应建立新连接，实际连接数=${totalConnections}`);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it('使用 128 位 IPv6 规范化解析与 CIDR 掩码精确拦截保留/过渡段并放行公网地址', async () => {
    // 必须拦截的 IPv6 地址（覆盖非压缩回环、非压缩映射、IPv4 兼容、NAT64、ULA、链路本地、站点本地、组播、6to4、Teredo、丢弃前缀、区域索引与非法格式）
    const blockedIps = [
      '::',
      '0:0:0:0:0:0:0:0',
      '::1',
      '0:0:0:0:0:0:0:1',
      '0000:0000:0000:0000:0000:0000:0000:0001',
      '::ffff:127.0.0.1',
      '0:0:0:0:0:ffff:127.0.0.1',
      '::ffff:7f00:1',
      '0:0:0:0:0:ffff:169.254.169.254',
      '::ffff:10.0.0.1',
      '::127.0.0.1',
      '0:0:0:0:0:0:127.0.0.1',
      '::93.184.216.34',
      '64:ff9b::a9fe:a9fe',
      '64:ff9b::127.0.0.1',
      '64:ff9b:1::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%eth0',
      'febf::1',
      'fec0::1',
      'feff::1',
      'ff02::1',
      '2002:7f00:0001::1',
      '2001::1',
      '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '100::1',
      '2606:4700:4700::1111%eth0',
      '',
      'not-an-ip',
      ':::1',
      '127.0.0.1::1',
      '1:2:3:4:5:6:7:8:9',
    ];

    for (const ip of blockedIps) {
      assert.equal(isBlockedIpAddress(ip), true, `预期拦截 IP: ${ip}`);
    }

    // 必须放行的公网 IPv6 与映射到公网 IPv4 的 ::ffff:0:0/96 地址（消除 fc::1 误杀）
    const allowedIps = [
      'fc::1',
      'fd::1',
      'fe::1',
      'ff::1',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '2400:3200::1',
      '::ffff:93.184.216.34',
      '0:0:0:0:0:ffff:93.184.216.34',
      '::ffff:5db8:d822',
    ];

    for (const ip of allowedIps) {
      assert.equal(isBlockedIpAddress(ip), false, `预期放行公网 IP: ${ip}`);
    }

    assert.equal(isBlockedHostname('[fe80::1%eth0]'), true);
    assert.equal(isBlockedHostname('[fc::1]'), false);

    // 验证 DNS 解析返回非压缩回环/映射地址时被拦截，返回公网 fc::1 或公网映射地址时放行
    const dnsLookup: DnsLookupAllFn = async (hostname) => {
      if (hostname === 'uncompressed-loopback.example.com') {
        return [{ address: '0:0:0:0:0:0:0:1', family: 6 }];
      }
      if (hostname === 'uncompressed-mapped-private.example.com') {
        return [{ address: '0:0:0:0:0:ffff:127.0.0.1', family: 6 }];
      }
      if (hostname === 'public-fc.example.com') {
        return [{ address: 'fc::1', family: 6 }];
      }
      if (hostname === 'public-mapped.example.com') {
        return [{ address: '::ffff:93.184.216.34', family: 6 }];
      }
      return [{ address: '93.184.216.34', family: 4 }];
    };

    await assert.rejects(
      () => resolveProxyTarget('https://uncompressed-loopback.example.com/dav', { dnsLookup }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );
    await assert.rejects(
      () => resolveProxyTarget('https://uncompressed-mapped-private.example.com/dav', { dnsLookup }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    const resolvedPublicFc = await resolveProxyTarget('https://public-fc.example.com/dav', { dnsLookup });
    assert.deepEqual(resolvedPublicFc.pinnedAddresses, [{ address: 'fc::1', family: 6 }]);

    const resolvedPublicMapped = await resolveProxyTarget('https://public-mapped.example.com/dav', {
      dnsLookup,
    });
    assert.deepEqual(resolvedPublicMapped.pinnedAddresses, [
      { address: '::ffff:93.184.216.34', family: 6 },
    ]);
  });

  it('规范化异大小写转发请求头去重并在头值含非法字符时直接返回 400', async () => {
    let capturedHeaders: Record<string, string> | undefined;
    let upstreamCallCount = 0;

    const fakeHttpsRequest: ProxyHttpRequestFn = (_url, opts, callback) => {
      upstreamCallCount += 1;
      capturedHeaders = opts.headers as Record<string, string>;
      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => req;
      req.end = (() => {
        const fakeRes = new EventEmitter() as http.IncomingMessage;
        fakeRes.statusCode = 200;
        fakeRes.statusMessage = 'OK';
        fakeRes.headers = { 'content-type': 'text/plain' };
        fakeRes.complete = true;
        fakeRes.destroy = () => fakeRes;
        callback(fakeRes);
        fakeRes.emit('data', Buffer.from('ok'));
        fakeRes.emit('end');
        return req;
      }) as http.ClientRequest['end'];
      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpsRequest: fakeHttpsRequest,
    });

    try {
      // 同名异大小写请求头应统一折叠为规范小写键，不产生重复键
      const okRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://dav.example.com/note.md',
          method: 'GET',
          headers: {
            Authorization: 'Basic old',
            authorization: 'Basic latest',
            'Content-Type': 'text/plain',
            'CONTENT-TYPE': 'text/markdown',
            Depth: '1',
          },
        }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(upstreamCallCount, 1);
      assert.deepEqual(capturedHeaders, {
        authorization: 'Basic latest',
        'content-type': 'text/markdown',
        depth: '1',
      });

      // 包含换行符、控制字符或非 ASCII 字符的头值必须直接返回 400 且绝不触发上游请求
      const invalidHeaderCases: Array<Record<string, string>> = [
        { Authorization: 'Basic abc\r\nX-Injected: 1' },
        { Authorization: 'Basic abc\ndef' },
        { 'User-Agent': 'Pumpkin\x00MD' },
        { 'User-Agent': 'Pumpkin\x7fMD' },
        { 'User-Agent': '南瓜笔记/1.0' },
      ];

      for (const badHeaders of invalidHeaderCases) {
        const badRes = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: 'https://dav.example.com/note.md',
            method: 'GET',
            headers: badHeaders,
          }),
        });
        assert.equal(badRes.status, 400, `非法请求头应返回 400: ${JSON.stringify(badHeaders)}`);
      }
      assert.equal(upstreamCallCount, 1);
    } finally {
      await proxy.close();
    }
  });

  it('上游 requestFn 或 req.end 同步抛错时立即清理 20s 定时器并销毁请求，避免定时器泄漏', async () => {
    const trackedTimeouts = new Set<ReturnType<typeof setTimeout>>();
    const clearedTimeouts = new Set<ReturnType<typeof setTimeout>>();
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;

    // 临时包装定时器 API 以精确验证 20 秒超时定时器是否被立即释放
    globalThis.setTimeout = ((
      fn: (...args: unknown[]) => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      const handle = originalSetTimeout(fn, delay, ...args);
      if (delay === 20_000) {
        trackedTimeouts.add(handle);
      }
      return handle;
    }) as typeof setTimeout;

    globalThis.clearTimeout = ((handle: ReturnType<typeof setTimeout> | undefined) => {
      if (handle !== undefined && trackedTimeouts.has(handle)) {
        clearedTimeouts.add(handle);
      }
      return originalClearTimeout(handle);
    }) as typeof clearTimeout;

    let endDestroyed = false;
    let mode: 'throw-request' | 'throw-end' = 'throw-request';

    const syncThrowingHttpsRequest: ProxyHttpRequestFn = () => {
      if (mode === 'throw-request') {
        const err = new TypeError('Invalid character in header content') as NodeJS.ErrnoException;
        err.code = 'ERR_INVALID_CHAR';
        throw err;
      }
      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => {
        endDestroyed = true;
        return req;
      };
      req.end = (() => {
        throw new Error('sync end failure');
      }) as http.ClientRequest['end'];
      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpsRequest: syncThrowingHttpsRequest,
      timeoutMs: 20_000,
    });

    try {
      const res1 = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://dav.example.com/sync-throw', method: 'GET' }),
      });
      assert.equal(res1.status, 502);

      mode = 'throw-end';
      const res2 = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://dav.example.com/sync-end-throw', method: 'PUT', body: 'hi' }),
      });
      assert.equal(res2.status, 502);
      assert.equal(endDestroyed, true);

      assert.equal(trackedTimeouts.size, 2);
      assert.equal(clearedTimeouts.size, 2);
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      await proxy.close();
    }
  });

  it('上游响应未触发 end 且 complete 为假时提前触发 close 应立即快速失败而非挂起至超时', async () => {
    const fakeHttpsRequest: ProxyHttpRequestFn = (_url, _opts, callback) => {
      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => req;
      req.end = (() => {
        const fakeRes = new EventEmitter() as http.IncomingMessage;
        fakeRes.statusCode = 200;
        fakeRes.statusMessage = 'OK';
        fakeRes.headers = { 'content-type': 'text/plain' };
        fakeRes.complete = false;
        fakeRes.destroy = () => fakeRes;
        callback(fakeRes);
        fakeRes.emit('data', Buffer.from('partial-body'));
        // 模拟上游响应流未完整结束即断开连接（仅触发 close，不触发 end/aborted/error）
        fakeRes.emit('close');
        return req;
      }) as http.ClientRequest['end'];
      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpsRequest: fakeHttpsRequest,
      timeoutMs: 20_000,
    });

    try {
      const startedAt = Date.now();
      const res = await fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://dav.example.com/premature-close', method: 'GET' }),
      });
      const elapsedMs = Date.now() - startedAt;

      assert.equal(res.status, 502);
      assert.ok(elapsedMs < 2000, `上游提前 close 应立即快速失败，实际耗时 ${elapsedMs}ms`);
    } finally {
      await proxy.close();
    }
  });

  it('下游客户端主动断连时应立即中止上游请求且不对已关闭响应重复写入', async () => {
    let upstreamSignal: AbortSignal | undefined;
    let upstreamDestroyed = false;
    let upstreamStartedResolve: (() => void) | null = null;
    const upstreamStarted = new Promise<void>((resolve) => {
      upstreamStartedResolve = resolve;
    });
    let upstreamAbortedResolve: (() => void) | null = null;
    const upstreamAborted = new Promise<void>((resolve) => {
      upstreamAbortedResolve = resolve;
    });

    const hangingHttpsRequest: ProxyHttpRequestFn = (_url, opts, _callback) => {
      upstreamSignal = opts.signal;
      const req = new EventEmitter() as http.ClientRequest;
      req.destroy = () => {
        upstreamDestroyed = true;
        upstreamAbortedResolve?.();
        return req;
      };
      req.end = (() => {
        upstreamStartedResolve?.();
        return req;
      }) as http.ClientRequest['end'];
      opts.signal?.addEventListener('abort', () => {
        upstreamAbortedResolve?.();
      });
      return req;
    };

    const proxy = await startProxyTestApp(true, {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      httpsRequest: hangingHttpsRequest,
      timeoutMs: 20_000,
    });

    try {
      const clientController = new AbortController();
      const fetchPromise = fetch(`${proxy.baseUrl}/api/sync/webdav-proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://dav.example.com/slow-hang', method: 'GET' }),
        signal: clientController.signal,
      }).catch(() => undefined);

      await upstreamStarted;
      // 模拟下游客户端中途取消请求并断开连接
      clientController.abort();

      await Promise.race([
        upstreamAborted,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('下游断连后未及时中止上游请求')), 2000)
        ),
      ]);
      await fetchPromise;

      assert.equal(upstreamSignal?.aborted, true);
      assert.equal(upstreamDestroyed, true);
    } finally {
      await proxy.close();
    }
  });
});
