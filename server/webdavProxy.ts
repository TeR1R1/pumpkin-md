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

/** 内部错误：下游客户端已主动断开连接，用于区分上游超时与客户端中止 */
class ProxyClientAbortedError extends Error {
  constructor() {
    super('客户端已断开连接');
    this.name = 'ProxyClientAbortedError';
  }
}

/** 校验转发请求头值：仅允许可见 ASCII 字符，拒绝换行符、控制字符及非 ASCII 字符 */
const INVALID_HEADER_VALUE_REGEX = /[^\x20-\x7e]/;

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

const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // 运营商级 NAT（CGNAT）
  ['127.0.0.0', 8], // 本地回环
  ['169.254.0.0', 16], // 链路本地与云元数据地址（169.254.169.254）
  ['172.16.0.0', 12], // 私网 RFC1918
  ['192.0.0.0', 24],
  ['192.168.0.0', 16], // 私网 RFC1918
  ['198.18.0.0', 15], // 基准测试网段
  ['224.0.0.0', 4], // 组播
  ['240.0.0.0', 4], // 保留地址
];

function isBlockedIpv4Int(ipInt: number): boolean {
  return BLOCKED_IPV4_CIDRS.some(([base, len]) => isIpv4InCidr(ipInt, base, len));
}

/**
 * 解析 IPv6 压缩分隔符单侧的 16 位十六进制分组；
 * 仅在允许且位于最末尾时展开点分十进制 IPv4 片段为两个 16 位分组。
 */
function parseIpv6SideGroups(side: string, allowTrailingIpv4: boolean): number[] | null {
  if (side === '') return [];
  const tokens = side.split(':');
  const groups: number[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) return null;

    if (token.includes('.')) {
      if (!allowTrailingIpv4 || i !== tokens.length - 1) return null;
      const ipv4Int = parseIpv4ToInt(token);
      if (ipv4Int === null) return null;
      groups.push((ipv4Int >>> 16) & 0xffff, ipv4Int & 0xffff);
      continue;
    }

    if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
    groups.push(parseInt(token, 16));
  }

  return groups;
}

/**
 * 将 IPv6 字符串规范化解析为 128 位 BigInt 数值：
 * 剥离方括号与区域索引（%zone），统一展开 :: 压缩段及尾部点分十进制 IPv4 片段。
 */
function parseIpv6ToBigInt(rawIp: string): bigint | null {
  const clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!clean) return null;

  const doubleColonParts = clean.split('::');
  if (doubleColonParts.length > 2) return null;

  let groups: number[];
  if (doubleColonParts.length === 1) {
    const parsedGroups = parseIpv6SideGroups(doubleColonParts[0], true);
    if (!parsedGroups || parsedGroups.length !== 8) return null;
    groups = parsedGroups;
  } else {
    const leftGroups = parseIpv6SideGroups(doubleColonParts[0], false);
    const rightGroups = parseIpv6SideGroups(doubleColonParts[1], true);
    if (!leftGroups || !rightGroups) return null;
    const missingCount = 8 - (leftGroups.length + rightGroups.length);
    if (missingCount < 1) return null;
    groups = [...leftGroups, ...new Array<number>(missingCount).fill(0), ...rightGroups];
  }

  let value = 0n;
  for (const group of groups) {
    value = (value << 16n) | BigInt(group);
  }
  return value;
}

/** 基于 128 位位掩码判断 IPv6 数值是否落入指定 CIDR 前缀 */
function isIpv6InCidr(ipValue: bigint, baseValue: bigint, prefixLen: number): boolean {
  if (prefixLen <= 0) return true;
  if (prefixLen >= 128) return ipValue === baseValue;
  const shift = BigInt(128 - prefixLen);
  return (ipValue >> shift) === (baseValue >> shift);
}

interface ParsedIpv6Cidr {
  baseValue: bigint;
  prefixLen: number;
}

const IPV6_V4_MAPPED_PREFIX_BASE = parseIpv6ToBigInt('::ffff:0:0')!;

/** 受限 IPv6 保留与过渡段 CIDR 列表（使用 128 位前缀精确匹配） */
const BLOCKED_IPV6_CIDRS: ReadonlyArray<ParsedIpv6Cidr> = (
  [
    ['::', 128], // 未指定地址
    ['::1', 128], // 本地回环
    ['::', 96], // 已废弃 IPv4 兼容段
    ['64:ff9b::', 96], // NAT64 知名过渡前缀
    ['64:ff9b:1::', 48], // NAT64 本地过渡前缀
    ['fc00::', 7], // 唯一本地地址（ULA）
    ['fe80::', 10], // 链路本地地址
    ['fec0::', 10], // 已废弃站点本地地址
    ['ff00::', 8], // 组播地址
    ['2002::', 16], // 6to4 过渡前缀
    ['2001::', 32], // Teredo 隧道前缀
    ['100::', 64], // 丢弃前缀（RFC 6666）
  ] as const
).map(([baseIp, prefixLen]) => ({
  baseValue: parseIpv6ToBigInt(baseIp)!,
  prefixLen,
}));

export function isBlockedIpAddress(ip: string): boolean {
  const trimmed = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!trimmed) return true;

  // 带区域索引（%zone）的 IPv6 地址仅限本地链路作用域，一律默认拒绝
  if (trimmed.includes('%')) return true;

  const ipVersion = net.isIP(trimmed);
  if (ipVersion === 4) {
    const ipInt = parseIpv4ToInt(trimmed);
    if (ipInt === null) return true;
    return isBlockedIpv4Int(ipInt);
  }

  if (ipVersion === 6) {
    const ipv6Value = parseIpv6ToBigInt(trimmed);
    if (ipv6Value === null) return true;

    // 针对 ::ffff:0:0/96（IPv4 映射 IPv6）提取低 32 位并复用 IPv4 拦截规则
    if (isIpv6InCidr(ipv6Value, IPV6_V4_MAPPED_PREFIX_BASE, 96)) {
      const mappedIpv4Int = Number(ipv6Value & 0xffffffffn) >>> 0;
      return isBlockedIpv4Int(mappedIpv4Int);
    }

    return BLOCKED_IPV6_CIDRS.some(({ baseValue, prefixLen }) =>
      isIpv6InCidr(ipv6Value, baseValue, prefixLen)
    );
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
  const bareWithoutZone = bare.split('%')[0];
  if (net.isIP(bareWithoutZone) !== 0) {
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
  signal?: AbortSignal;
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
    signal,
    httpRequest,
    httpsRequest,
  } = params;

  if (signal?.aborted) {
    return Promise.reject(new ProxyClientAbortedError());
  }

  const isHttps = targetUrl.protocol === 'https:';
  const requestFn: ProxyHttpRequestFn = isHttps
    ? (httpsRequest ?? ((url, opts, cb) => https.request(url, opts, cb)))
    : (httpRequest ?? ((url, opts, cb) => http.request(url, opts, cb)));

  const controller = new AbortController();
  let abortReason: 'timeout' | 'size_limit' | 'client_abort' | null = null;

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

    const onExternalAbort = () => {
      if (settled) return;
      abortReason = 'client_abort';
      controller.abort();
      destroyUpstreamConnection();
      settleReject(new ProxyClientAbortedError());
    };

    const timeout = setTimeout(() => {
      abortReason = 'timeout';
      controller.abort();
      destroyUpstreamConnection();
    }, timeoutMs);

    const cleanupTimeout = () => {
      clearTimeout(timeout);
      if (signal) {
        signal.removeEventListener('abort', onExternalAbort);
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

    /** 按中止原因统一收敛错误类型，确保 413、504 与客户端断连互不混淆 */
    const rejectByAbortReason = (fallbackErr: unknown) => {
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
      if (abortReason === 'client_abort') {
        settleReject(new ProxyClientAbortedError());
        return;
      }
      settleReject(fallbackErr);
    };

    if (signal) {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let requestSetupCompleted = false;
    try {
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
        let responseEnded = false;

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
          responseEnded = true;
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
          rejectByAbortReason(new Error('Upstream response aborted'));
        });

        // 上游响应未完整结束即提前关闭时快速失败，避免挂起至 20 秒超时
        upstreamRes.on('close', () => {
          if (settled || responseEnded || upstreamRes.complete) return;
          rejectByAbortReason(new Error('Upstream response closed before completion'));
        });

        upstreamRes.on('error', (err) => {
          rejectByAbortReason(err);
        });
      });

      upstreamReqRef = upstreamReq;

      upstreamReq.on('error', (err) => {
        rejectByAbortReason(err);
      });

      if (body !== undefined) {
        upstreamReq.end(body, 'utf-8');
      } else {
        upstreamReq.end();
      }
      requestSetupCompleted = true;
    } catch (syncErr: unknown) {
      destroyUpstreamConnection();
      settleReject(syncErr);
    } finally {
      if (!requestSetupCompleted) {
        cleanupTimeout();
      }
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
    // 监听下游客户端断连事件，及时中止正在进行的上游请求并避免向已关闭响应重复写入
    const clientAbortController = new AbortController();
    const isResponseClosed = () =>
      clientAbortController.signal.aborted || res.writableEnded || res.destroyed;

    const onClientDisconnect = () => {
      if (!res.writableEnded && !clientAbortController.signal.aborted) {
        clientAbortController.abort();
      }
    };
    req.on('aborted', onClientDisconnect);
    res.on('close', onClientDisconnect);

    try {
      const { url, method, headers, body } = req.body ?? {};
      const normalizedMethod =
        typeof method === 'string' ? method.trim().toUpperCase() : '';

      if (!ALLOWED_WEBDAV_METHODS.has(normalizedMethod)) {
        if (!isResponseClosed()) {
          res.status(400).json({ error: `不支持的 WebDAV 请求方法: ${normalizedMethod || 'EMPTY'}` });
        }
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
        if (!isResponseClosed()) {
          res.status(400).json({ error: '请求体必须为字符串' });
        }
        return;
      }

      const bodyString = typeof body === 'string' ? body : undefined;
      if (
        bodyString !== undefined &&
        Buffer.byteLength(bodyString, 'utf-8') > MAX_PROXY_REQUEST_BODY_BYTES
      ) {
        if (!isResponseClosed()) {
          res.status(413).json({ error: '代理请求体超过 5MB 上限' });
        }
        return;
      }

      // 仅在单次请求内存中转发白名单请求头，统一转为规范小写键并前置校验非法字符
      const forwardHeaders: Record<string, string> = {};
      if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
        for (const [rawKey, rawVal] of Object.entries(headers as Record<string, unknown>)) {
          if (typeof rawVal !== 'string') continue;
          const lowerKey = rawKey.trim().toLowerCase();
          if (!ALLOWED_FORWARD_HEADERS.has(lowerKey)) continue;

          if (INVALID_HEADER_VALUE_REGEX.test(rawVal)) {
            throw new ProxySecurityError('请求头包含非法字符', 400);
          }

          if (lowerKey === 'destination') {
            await validateProxyTargetUrl(rawVal, {
              allowInsecureDev,
              dnsLookup: options.dnsLookup,
              dnsCache,
            });
          }
          forwardHeaders[lowerKey] = rawVal;
        }
      }

      if (isResponseClosed()) {
        return;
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
        signal: clientAbortController.signal,
        httpRequest: options.httpRequest,
        httpsRequest: options.httpsRequest,
      });

      if (isResponseClosed()) {
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: upstreamRes.headers,
        body: upstreamRes.body,
      });
    } catch (err: unknown) {
      if (err instanceof ProxyClientAbortedError || isResponseClosed()) {
        return;
      }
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
      // 严禁在日志或响应中暴露请求头、Authorization、查询参数或凭据
      const errCode = (err as NodeJS.ErrnoException | null)?.code;
      console.warn('[webdavProxy] 代理请求上游 WebDAV 服务失败:', {
        errName: errName || 'UnknownError',
        code: errCode,
      });
      res.status(502).json({
        error: '无法连接目标 WebDAV 服务器，请检查地址与网络连通性',
      });
    } finally {
      req.off('aborted', onClientDisconnect);
      res.off('close', onClientDisconnect);
    }
  };

  handler.close = () => {
    httpAgent.destroy();
    httpsAgent.destroy();
    dnsCache.clear();
  };

  return handler;
}
