import dns from 'dns/promises';
import net from 'net';
import type express from 'express';

const ALLOWED_WEBDAV_METHODS = new Set([
  'OPTIONS',
  'PROPFIND',
  'GET',
  'PUT',
  'MKCOL',
  'MOVE',
  'DELETE',
]);

const ALLOWED_FORWARD_HEADERS = new Set([
  'authorization',
  'depth',
  'content-type',
  'if-match',
  'if-none-match',
  'destination',
  'overwrite',
  'accept',
  'user-agent',
]);

const MAX_PROXY_REQUEST_BODY_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PROXY_RESPONSE_BODY_BYTES = 10 * 1024 * 1024; // 10MB
const PROXY_TIMEOUT_MS = 20_000;

export class ProxySecurityError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'ProxySecurityError';
    this.statusCode = statusCode;
  }
}

export interface ProxyValidationOptions {
  allowInsecureDev?: boolean;
  skipDnsLookup?: boolean;
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8) | num;
  }
  return value >>> 0;
}

function isIpv4InCidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isBlockedIpAddress(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!trimmed) return true;

  // Strip IPv6 zone index (e.g. fe80::1%eth0)
  const cleanIp = trimmed.split('%')[0];

  const ipVersion = net.isIP(cleanIp);
  if (ipVersion === 4) {
    const ipInt = parseIpv4ToInt(cleanIp);
    if (ipInt === null) return true;
    const blockedCidrs: Array<[string, number]> = [
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10], // CGNAT
      ['127.0.0.0', 8], // Loopback
      ['169.254.0.0', 16], // Link-local & cloud metadata (169.254.169.254)
      ['172.16.0.0', 12], // Private RFC1918
      ['192.0.0.0', 24],
      ['192.168.0.0', 16], // Private RFC1918
      ['198.18.0.0', 15], // Benchmark
      ['224.0.0.0', 4], // Multicast
      ['240.0.0.0', 4], // Reserved
    ];
    return blockedCidrs.some(([base, len]) => isIpv4InCidr(ipInt, base, len));
  }

  if (ipVersion === 6) {
    if (cleanIp === '::' || cleanIp === '::1') return true;
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (cleanIp.startsWith('::ffff:')) {
      const mapped = cleanIp.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isBlockedIpAddress(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isBlockedIpAddress(ipv4);
        }
      }
      return true;
    }
    // Unique local fc00::/7 (fc.. or fd..), link-local fe80::/10 (fe80..febf), multicast ff00::/8
    if (
      cleanIp.startsWith('fc') ||
      cleanIp.startsWith('fd') ||
      /^fe[89ab]/i.test(cleanIp) ||
      cleanIp.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }
  const bare = lower.replace(/^\[|\]$/g, '');
  if (net.isIP(bare) !== 0) {
    return isBlockedIpAddress(bare);
  }
  return false;
}

export async function validateProxyTargetUrl(
  rawUrl: string,
  options: ProxyValidationOptions = {}
): Promise<URL> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ProxySecurityError('缺少有效的目标 WebDAV 地址', 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ProxySecurityError('目标 WebDAV 地址格式无效', 400);
  }

  const allowInsecure = Boolean(options.allowInsecureDev);
  if (parsed.protocol !== 'https:') {
    if (!(allowInsecure && parsed.protocol === 'http:')) {
      throw new ProxySecurityError('仅允许使用 HTTPS 协议访问 WebDAV 服务', 400);
    }
  }

  if (parsed.username || parsed.password) {
    throw new ProxySecurityError('请勿在 URL 中明文嵌入凭据，请使用 Authorization 请求头', 400);
  }

  if (!allowInsecure) {
    if (isBlockedHostname(parsed.hostname)) {
      throw new ProxySecurityError('禁止通过代理访问本地回环、元数据或内网地址', 403);
    }

    if (!options.skipDnsLookup && net.isIP(parsed.hostname.replace(/^\[|\]$/g, '')) === 0) {
      let records: Array<{ address: string }>;
      try {
        records = await dns.lookup(parsed.hostname, { all: true });
      } catch {
        throw new ProxySecurityError('无法解析目标主机域名，请检查服务器地址', 400);
      }
      if (!records || records.length === 0) {
        throw new ProxySecurityError('目标主机 DNS 解析结果为空', 400);
      }
      for (const rec of records) {
        if (isBlockedIpAddress(rec.address)) {
          throw new ProxySecurityError('目标域名解析至受限内网或回环地址，已拦截', 403);
        }
      }
    }
  }

  return parsed;
}

export function createWebDavProxyHandler(isProd: boolean): express.RequestHandler {
  return async (req, res) => {
    try {
      const { url, method, headers, body } = req.body ?? {};
      const normalizedMethod =
        typeof method === 'string' ? method.trim().toUpperCase() : '';

      if (!ALLOWED_WEBDAV_METHODS.has(normalizedMethod)) {
        res.status(400).json({ error: `不支持的 WebDAV 请求方法: ${normalizedMethod || 'EMPTY'}` });
        return;
      }

      const allowInsecureDev =
        !isProd && process.env.ALLOW_INSECURE_WEBDAV_PROXY === 'true';

      const targetUrl = await validateProxyTargetUrl(url, { allowInsecureDev });

      if (body !== undefined && body !== null && typeof body !== 'string') {
        res.status(400).json({ error: '请求体必须为字符串' });
        return;
      }

      const bodyString = typeof body === 'string' ? body : undefined;
      if (
        bodyString !== undefined &&
        Buffer.byteLength(bodyString, 'utf-8') > MAX_PROXY_REQUEST_BODY_BYTES
      ) {
        res.status(413).json({ error: '代理请求体超过 5MB 上限' });
        return;
      }

      // Forward only allowlisted headers strictly in-memory for this single request
      const forwardHeaders: Record<string, string> = {};
      if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
        for (const [rawKey, rawVal] of Object.entries(headers as Record<string, unknown>)) {
          if (typeof rawVal !== 'string') continue;
          const lowerKey = rawKey.toLowerCase();
          if (!ALLOWED_FORWARD_HEADERS.has(lowerKey)) continue;

          if (lowerKey === 'destination') {
            await validateProxyTargetUrl(rawVal, { allowInsecureDev });
          }
          forwardHeaders[rawKey] = rawVal;
        }
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

      try {
        const upstreamRes = await fetch(targetUrl.toString(), {
          method: normalizedMethod,
          headers: forwardHeaders,
          body:
            normalizedMethod === 'GET' || normalizedMethod === 'OPTIONS'
              ? undefined
              : bodyString,
          redirect: 'manual',
          signal: controller.signal,
        });

        const contentLengthHeader = upstreamRes.headers.get('content-length');
        if (
          contentLengthHeader &&
          Number(contentLengthHeader) > MAX_PROXY_RESPONSE_BODY_BYTES
        ) {
          res.status(502).json({ error: '远端响应体积超过 10MB 上限' });
          return;
        }

        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        if (buf.byteLength > MAX_PROXY_RESPONSE_BODY_BYTES) {
          res.status(502).json({ error: '远端响应体积超过 10MB 上限' });
          return;
        }

        const safeResponseHeaders: Record<string, string> = {};
        for (const headerName of ['etag', 'content-type', 'last-modified', 'dav', 'location']) {
          const val = upstreamRes.headers.get(headerName);
          if (val !== null) {
            safeResponseHeaders[headerName] = val;
          }
        }

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: safeResponseHeaders,
          body: buf.toString('utf-8'),
        });
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: unknown) {
      if (err instanceof ProxySecurityError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const errName = (err as Error | null)?.name;
      if (errName === 'AbortError') {
        res.status(504).json({ error: '连接 WebDAV 服务器超时，请检查网络或服务状态' });
        return;
      }
      // Never log or expose request headers, Authorization, query params, or credentials
      const errCode = (err as NodeJS.ErrnoException | null)?.code;
      console.warn('[webdavProxy] 代理请求上游 WebDAV 服务失败:', {
        errName: errName || 'UnknownError',
        code: errCode,
      });
      res.status(502).json({
        error: '无法连接目标 WebDAV 服务器，请检查地址与网络连通性',
      });
    }
  };
}
