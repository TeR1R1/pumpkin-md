import type { LookupAddress, LookupOptions } from 'node:dns';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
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
const DEFAULT_DNS_CACHE_TTL_MS = 30_000;
const DEFAULT_DNS_CACHE_MAX_ENTRIES = 128;
const DEFAULT_PROXY_AGENT_MAX_SOCKETS = 16;
const DEFAULT_PROXY_AGENT_MAX_FREE_SOCKETS = 8;
const DEFAULT_PROXY_AGENT_TIMEOUT_MS = 30_000;

export class ProxySecurityError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'ProxySecurityError';
    this.statusCode = statusCode;
  }
}

class ProxyResponseTooLargeError extends Error {
  constructor() {
    super('远端响应体积超过 10MB 上限');
    this.name = 'ProxyResponseTooLargeError';
  }
}

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

export interface ProxyValidationOptions {
  allowInsecureDev?: boolean;
  skipDnsLookup?: boolean;
  dnsLookup?: DnsLookupAllFn;
  /** 可选短 TTL 安全 DNS 缓存实例，仅缓存已通过私网拦截校验的公网地址 */
  dnsCache?: SafeDnsCache;
}

export interface ResolvedProxyTarget {
  url: URL;
  pinnedAddresses: PinnedAddress[];
}

export type ProxyHttpRequestFn = (
  url: URL,
  options: https.RequestOptions,
  callback: (res: http.IncomingMessage) => void
) => http.ClientRequest;

export interface WebDavProxyHandlerOptions {
  dnsLookup?: DnsLookupAllFn;
  maxResponseBytes?: number;
  timeoutMs?: number;
  allowInsecureDev?: boolean;
  httpRequest?: ProxyHttpRequestFn;
  httpsRequest?: ProxyHttpRequestFn;
  /** DNS 缓存存活时间（毫秒），默认 30 秒 */
  dnsCacheTtlMs?: number;
  /** DNS 缓存最大条目数，默认 128 条 */
  dnsCacheMaxEntries?: number;
  /** 自定义时钟函数，便于单元测试确定性验证 TTL 过期行为 */
  now?: () => number;
}

export interface WebDavProxyHandler extends express.RequestHandler {
  /** 销毁代理实例持有的 Keep-Alive 连接池并清空 DNS 缓存 */
  close: () => void;
}

interface DnsCacheEntry {
  addresses: PinnedAddress[];
  expiresAt: number;
}

/**
 * 短 TTL、有界容量的安全 DNS 缓存：
 * 仅缓存全部通过 isBlockedIpAddress 校验的公网 PinnedAddress[]，
 * 绝不缓存私网/回环/元数据地址、拦截结果或解析错误。
 */
export class SafeDnsCache {
  private readonly entries = new Map<string, DnsCacheEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options?: { ttlMs?: number; maxEntries?: number; now?: () => number }) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_DNS_CACHE_TTL_MS;
    this.maxEntries = Math.max(1, Math.floor(options?.maxEntries ?? DEFAULT_DNS_CACHE_MAX_ENTRIES));
    this.now = options?.now ?? (() => Date.now());
  }

  private normalizeKey(hostname: string): string {
    return hostname.trim().toLowerCase().replace(/\.$/, '');
  }

  get(hostname: string): PinnedAddress[] | null {
    if (this.ttlMs <= 0) return null;
    const key = this.normalizeKey(hostname);
    if (!key) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    // 命中时刷新 LRU 顺序
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.addresses.map((addr) => ({ ...addr }));
  }

  set(hostname: string, addresses: readonly PinnedAddress[]): void {
    if (this.ttlMs <= 0 || addresses.length === 0) return;
    // 二次安全兜底：绝不缓存任何受限地址
    if (addresses.some((addr) => isBlockedIpAddress(addr.address))) {
      return;
    }
    const key = this.normalizeKey(hostname);
    if (!key) return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const currentTime = this.now();
      for (const [existingKey, existingEntry] of this.entries) {
        if (currentTime >= existingEntry.expiresAt) {
          this.entries.delete(existingKey);
        }
      }
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        if (oldestKey === undefined) break;
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      addresses: addresses.map((addr) => ({ ...addr })),
      expiresAt: this.now() + this.ttlMs,
    });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** 将固定目标 IP 列表编码为稳定的连接池区分键 */
export function buildPinnedAddressKey(pinnedAddresses: readonly PinnedAddress[]): string {
  if (pinnedAddresses.length === 0) return '';
  return pinnedAddresses.map((entry) => `${entry.family}:${entry.address}`).join(',');
}

interface PinnedAgentRequestOptions extends https.RequestOptions {
  pinnedIpKey?: string;
}

/** 覆写 getName 将固定目标 IP 列表纳入 HTTP Keep-Alive 连接池键，防止 DNS 变更后复用旧 IP 套接字 */
export class PinnedHttpAgent extends http.Agent {
  override getName(options: http.ClientRequestArgs & { pinnedIpKey?: string } = {}): string {
    const baseName = super.getName(options);
    const pinnedKey = typeof options.pinnedIpKey === 'string' ? options.pinnedIpKey : '';
    return `${baseName}:pinned=${pinnedKey}`;
  }
}

/** 覆写 getName 将固定目标 IP 列表纳入 HTTPS Keep-Alive 连接池键，与 SNI 双重隔离复用 */
export class PinnedHttpsAgent extends https.Agent {
  override getName(options: https.RequestOptions & { pinnedIpKey?: string } = {}): string {
    const baseName = super.getName(options);
    const pinnedKey = typeof options.pinnedIpKey === 'string' ? options.pinnedIpKey : '';
    return `${baseName}:pinned=${pinnedKey}`;
  }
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

export async function resolveProxyTarget(
  rawUrl: string,
  options: ProxyValidationOptions = {}
): Promise<ResolvedProxyTarget> {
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

  const pinnedAddresses: PinnedAddress[] = [];

  if (!allowInsecure) {
    if (isBlockedHostname(parsed.hostname)) {
      throw new ProxySecurityError('禁止通过代理访问本地回环、元数据或内网地址', 403);
    }

    const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
    if (!options.skipDnsLookup && net.isIP(bareHost) === 0) {
      const cachedAddresses = options.dnsCache?.get(parsed.hostname);
      if (
        cachedAddresses &&
        cachedAddresses.length > 0 &&
        cachedAddresses.every((entry) => !isBlockedIpAddress(entry.address))
      ) {
        pinnedAddresses.push(...cachedAddresses);
      } else {
        const lookupFn: DnsLookupAllFn =
          options.dnsLookup ?? ((host, opts) => dns.lookup(host, opts));
        let records: Array<{ address: string; family: number }>;
        try {
          records = await lookupFn(parsed.hostname, { all: true });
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
          const detectedFamily = net.isIP(rec.address.trim().replace(/^\[|\]$/g, '').split('%')[0]);
          const family: 4 | 6 =
            detectedFamily === 6 || (detectedFamily !== 4 && rec.family === 6) ? 6 : 4;
          pinnedAddresses.push({
            address: rec.address,
            family,
          });
        }
        // 仅当全部解析记录通过公网安全校验后才写入短 TTL 缓存
        options.dnsCache?.set(parsed.hostname, pinnedAddresses);
      }
    }
  }

  return {
    url: parsed,
    pinnedAddresses,
  };
}

export async function validateProxyTargetUrl(
  rawUrl: string,
  options: ProxyValidationOptions = {}
): Promise<URL> {
  const { url } = await resolveProxyTarget(rawUrl, options);
  return url;
}

export function createPinnedLookup(pinnedAddresses: readonly PinnedAddress[]): net.LookupFunction {
  return (
    hostname: string,
    lookupOptions: LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number
    ) => void
  ): void => {
    const requestedFamily =
      lookupOptions && typeof lookupOptions === 'object' ? lookupOptions.family : undefined;
    const candidates =
      requestedFamily === 4 || requestedFamily === 6
        ? pinnedAddresses.filter((entry) => entry.family === requestedFamily)
        : pinnedAddresses;

    if (candidates.length === 0) {
      const err = new Error(`ENOTFOUND ${hostname}`) as NodeJS.ErrnoException;
      err.code = 'ENOTFOUND';
      process.nextTick(() => callback(err, '', 0));
      return;
    }

    const wantAll = Boolean(lookupOptions && typeof lookupOptions === 'object' && lookupOptions.all);
    if (wantAll) {
      const list: LookupAddress[] = candidates.map((entry) => ({
        address: entry.address,
        family: entry.family,
      }));
      process.nextTick(() => callback(null, list));
      return;
    }

    const primary = candidates[0];
    process.nextTick(() => callback(null, primary.address, primary.family));
  };
}

interface UpstreamResponseResult {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

const SAFE_RESPONSE_HEADERS = ['etag', 'content-type', 'last-modified', 'dav', 'location'] as const;

function parseContentLength(headerValue: string | string[] | undefined): number | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function performUpstreamRequest(params: {
  targetUrl: URL;
  pinnedAddresses: readonly PinnedAddress[];
  method: string;
  headers: Record<string, string>;
  body?: string;
  maxResponseBytes: number;
  timeoutMs: number;
  agent: http.Agent | https.Agent;
  httpRequest?: ProxyHttpRequestFn;
  httpsRequest?: ProxyHttpRequestFn;
}): Promise<UpstreamResponseResult> {
  const {
    targetUrl,
    pinnedAddresses,
    method,
    headers,
    body,
    maxResponseBytes,
    timeoutMs,
    agent,
    httpRequest,
    httpsRequest,
  } = params;

  const isHttps = targetUrl.protocol === 'https:';
  const requestFn: ProxyHttpRequestFn = isHttps
    ? (httpsRequest ?? ((url, opts, cb) => https.request(url, opts, cb)))
    : (httpRequest ?? ((url, opts, cb) => http.request(url, opts, cb)));

  const controller = new AbortController();
  let abortReason: 'timeout' | 'size_limit' | null = null;

  const requestOptions: PinnedAgentRequestOptions = {
    method,
    headers,
    agent,
    signal: controller.signal,
    pinnedIpKey: buildPinnedAddressKey(pinnedAddresses),
  };

  if (pinnedAddresses.length > 0) {
    requestOptions.lookup = createPinnedLookup(pinnedAddresses);
  }

  if (isHttps) {
    const bareHost = targetUrl.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(bareHost) === 0) {
      requestOptions.servername = bareHost;
    }
  }

  return new Promise<UpstreamResponseResult>((resolve, reject) => {
    let settled = false;
    let activeUpstreamRes: http.IncomingMessage | null = null;
    let upstreamReqRef: http.ClientRequest | null = null;

    const cleanupTimeout = () => {
      clearTimeout(timeout);
    };

    /** 异常中止时彻底销毁上游响应与请求套接字，防止受污染连接回流 Keep-Alive 空闲池 */
    const destroyUpstreamConnection = () => {
      if (activeUpstreamRes) {
        activeUpstreamRes.destroy();
        activeUpstreamRes.socket?.destroy();
      }
      if (upstreamReqRef) {
        upstreamReqRef.destroy();
        upstreamReqRef.socket?.destroy();
      }
    };

    const settleResolve = (result: UpstreamResponseResult) => {
      if (settled) return;
      settled = true;
      cleanupTimeout();
      resolve(result);
    };

    const settleReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanupTimeout();
      reject(err);
    };

    const timeout = setTimeout(() => {
      abortReason = 'timeout';
      controller.abort();
      destroyUpstreamConnection();
    }, timeoutMs);

    const upstreamReq = requestFn(targetUrl, requestOptions, (upstreamRes) => {
      activeUpstreamRes = upstreamRes;
      const contentLength = parseContentLength(upstreamRes.headers['content-length']);
      if (contentLength !== null && contentLength > maxResponseBytes) {
        abortReason = 'size_limit';
        controller.abort();
        destroyUpstreamConnection();
        settleReject(new ProxyResponseTooLargeError());
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      upstreamRes.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bufChunk.byteLength;
        if (totalBytes > maxResponseBytes) {
          abortReason = 'size_limit';
          chunks.length = 0;
          controller.abort();
          destroyUpstreamConnection();
          settleReject(new ProxyResponseTooLargeError());
          return;
        }
        chunks.push(bufChunk);
      });

      upstreamRes.on('end', () => {
        if (settled) return;
        const fullBuf = Buffer.concat(chunks, totalBytes);
        const safeResponseHeaders: Record<string, string> = {};
        for (const headerName of SAFE_RESPONSE_HEADERS) {
          const val = upstreamRes.headers[headerName];
          if (typeof val === 'string') {
            safeResponseHeaders[headerName] = val;
          } else if (Array.isArray(val) && val.length > 0) {
            safeResponseHeaders[headerName] = val.join(', ');
          }
        }

        settleResolve({
          status: upstreamRes.statusCode ?? 502,
          statusText: upstreamRes.statusMessage ?? '',
          headers: safeResponseHeaders,
          body: fullBuf.toString('utf-8'),
        });
      });

      upstreamRes.on('aborted', () => {
        if (abortReason === 'size_limit') {
          settleReject(new ProxyResponseTooLargeError());
          return;
        }
        if (abortReason === 'timeout') {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          settleReject(abortErr);
          return;
        }
        settleReject(new Error('Upstream response aborted'));
      });

      upstreamRes.on('error', (err) => {
        if (abortReason === 'size_limit') {
          settleReject(new ProxyResponseTooLargeError());
          return;
        }
        if (abortReason === 'timeout') {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          settleReject(abortErr);
          return;
        }
        settleReject(err);
      });
    });

    upstreamReqRef = upstreamReq;

    upstreamReq.on('error', (err) => {
      if (abortReason === 'size_limit') {
        settleReject(new ProxyResponseTooLargeError());
        return;
      }
      if (abortReason === 'timeout') {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        settleReject(abortErr);
        return;
      }
      settleReject(err);
    });

    if (body !== undefined) {
      upstreamReq.end(body, 'utf-8');
    } else {
      upstreamReq.end();
    }
  });
}

export function createWebDavProxyHandler(
  isProd: boolean,
  options: WebDavProxyHandlerOptions = {}
): WebDavProxyHandler {
  // 在处理器实例作用域内创建受控 Keep-Alive 连接池与短 TTL 安全 DNS 缓存，避免跨实例共享污染
  const httpAgent = new PinnedHttpAgent({
    keepAlive: true,
    maxSockets: DEFAULT_PROXY_AGENT_MAX_SOCKETS,
    maxFreeSockets: DEFAULT_PROXY_AGENT_MAX_FREE_SOCKETS,
    timeout: DEFAULT_PROXY_AGENT_TIMEOUT_MS,
  });
  const httpsAgent = new PinnedHttpsAgent({
    keepAlive: true,
    maxSockets: DEFAULT_PROXY_AGENT_MAX_SOCKETS,
    maxFreeSockets: DEFAULT_PROXY_AGENT_MAX_FREE_SOCKETS,
    timeout: DEFAULT_PROXY_AGENT_TIMEOUT_MS,
  });
  const dnsCache = new SafeDnsCache({
    ttlMs: options.dnsCacheTtlMs,
    maxEntries: options.dnsCacheMaxEntries,
    now: options.now,
  });

  const handler: WebDavProxyHandler = async (req, res) => {
    try {
      const { url, method, headers, body } = req.body ?? {};
      const normalizedMethod =
        typeof method === 'string' ? method.trim().toUpperCase() : '';

      if (!ALLOWED_WEBDAV_METHODS.has(normalizedMethod)) {
        res.status(400).json({ error: `不支持的 WebDAV 请求方法: ${normalizedMethod || 'EMPTY'}` });
        return;
      }

      const allowInsecureDev =
        options.allowInsecureDev ??
        (!isProd && process.env.ALLOW_INSECURE_WEBDAV_PROXY === 'true');
      const maxResponseBytes = options.maxResponseBytes ?? MAX_PROXY_RESPONSE_BODY_BYTES;
      const timeoutMs = options.timeoutMs ?? PROXY_TIMEOUT_MS;

      const { url: targetUrl, pinnedAddresses } = await resolveProxyTarget(url, {
        allowInsecureDev,
        dnsLookup: options.dnsLookup,
        dnsCache,
      });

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
            await validateProxyTargetUrl(rawVal, {
              allowInsecureDev,
              dnsLookup: options.dnsLookup,
              dnsCache,
            });
          }
          forwardHeaders[rawKey] = rawVal;
        }
      }

      const upstreamRes = await performUpstreamRequest({
        targetUrl,
        pinnedAddresses,
        method: normalizedMethod,
        headers: forwardHeaders,
        body:
          normalizedMethod === 'GET' || normalizedMethod === 'OPTIONS'
            ? undefined
            : bodyString,
        maxResponseBytes,
        timeoutMs,
        agent: targetUrl.protocol === 'https:' ? httpsAgent : httpAgent,
        httpRequest: options.httpRequest,
        httpsRequest: options.httpsRequest,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: upstreamRes.headers,
        body: upstreamRes.body,
      });
    } catch (err: unknown) {
      if (err instanceof ProxySecurityError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      if (err instanceof ProxyResponseTooLargeError) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(413).json({ error: err.message });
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

  handler.close = () => {
    httpAgent.destroy();
    httpsAgent.destroy();
    dnsCache.clear();
  };

  return handler;
}
