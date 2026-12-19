import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_RESPONSE_READ_BYTES = 4096;
const MAX_SNIPPET_LENGTH = 1000;
const MAX_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'ip6-localhost',
  'ip6-loopback',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
];

export class SsrfError extends Error {
  constructor(message, code = 'SSRF_BLOCKED') {
    super(message);
    this.name = 'SsrfError';
    this.code = code;
    this.status = 400;
  }
}

const ipv4ToInt = (ip) => {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return (
    ((parts[0] << 24) >>> 0) +
    ((parts[1] << 16) >>> 0) +
    ((parts[2] << 8) >>> 0) +
    (parts[3] >>> 0)
  );
};

const IPV4_BLOCKED_CIDRS = [
  ['0.0.0.0', 8],       // Unspecified / current network
  ['10.0.0.0', 8],      // RFC 1918 private
  ['100.64.0.0', 10],   // RFC 6598 CGNAT / shared address space
  ['127.0.0.0', 8],     // Loopback
  ['169.254.0.0', 16],  // Link-local & cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],   // RFC 1918 private
  ['192.0.0.0', 24],    // IETF protocol assignments
  ['192.0.2.0', 24],    // TEST-NET-1
  ['192.168.0.0', 16],  // RFC 1918 private
  ['198.18.0.0', 15],   // Benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24],  // TEST-NET-3
  ['224.0.0.0', 4],     // Multicast
  ['240.0.0.0', 4],     // Reserved & broadcast (255.255.255.255)
].map(([base, prefix]) => {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { base: (ipv4ToInt(base) & mask) >>> 0, mask };
});

export const isBlockedIpv4 = (ip) => {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  return IPV4_BLOCKED_CIDRS.some(({ base, mask }) => ((value & mask) >>> 0) === base);
};

const parseIpv6ToBigInt = (rawIp) => {
  if (typeof rawIp !== 'string' || !rawIp || rawIp.includes('%')) {
    return null;
  }

  let ip = rawIp.toLowerCase();

  // Handle trailing embedded IPv4 (e.g., ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.includes('.')) {
    const ipv4Part = ip.slice(lastColon + 1);
    const v4Int = ipv4ToInt(ipv4Part);
    if (v4Int === null) return null;
    const high = ((v4Int >>> 16) & 0xffff).toString(16);
    const low = (v4Int & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];

  let groups;
  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array(missing).fill('0'), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let result = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    result = (result << 16n) | BigInt(parseInt(g, 16));
  }
  return result;
};

const makeIpv6Prefix = (hexAddr, prefixLen) => {
  const addr = parseIpv6ToBigInt(hexAddr);
  const shift = BigInt(128 - prefixLen);
  const mask = ((1n << 128n) - 1n) ^ ((1n << shift) - 1n);
  return { base: addr & mask, mask };
};

const IPV6_BLOCKED_CIDRS = [
  makeIpv6Prefix('::', 128),          // Unspecified
  makeIpv6Prefix('::1', 128),         // Loopback
  makeIpv6Prefix('::', 96),           // Deprecated IPv4-compatible IPv6
  makeIpv6Prefix('64:ff9b::', 96),    // NAT64 well-known prefix
  makeIpv6Prefix('64:ff9b:1::', 48),  // NAT64 local-use prefix
  makeIpv6Prefix('100::', 64),        // Discard-only
  makeIpv6Prefix('2001::', 32),       // Teredo
  makeIpv6Prefix('2001:db8::', 32),   // Documentation
  makeIpv6Prefix('2002::', 16),       // 6to4 (can embed private IPv4)
  makeIpv6Prefix('fc00::', 7),        // Unique local addresses (ULA)
  makeIpv6Prefix('fe80::', 10),       // Link-local
  makeIpv6Prefix('fec0::', 10),       // Deprecated site-local
  makeIpv6Prefix('ff00::', 8),        // Multicast
];

const IPV4_MAPPED_PREFIX = makeIpv6Prefix('::ffff:0:0', 96);

export const isBlockedIpv6 = (ip) => {
  if (typeof ip !== 'string' || ip.includes('%')) return true;

  const value = parseIpv6ToBigInt(ip);
  if (value === null) return true;

  // For IPv4-mapped IPv6 addresses (::ffff:a.b.c.d or ::ffff:xxxx:yyyy),
  // validate the embedded IPv4 address against blocked IPv4 ranges.
  if ((value & IPV4_MAPPED_PREFIX.mask) === IPV4_MAPPED_PREFIX.base) {
    const v4Int = Number(value & 0xffffffffn) >>> 0;
    const v4Str = [
      (v4Int >>> 24) & 0xff,
      (v4Int >>> 16) & 0xff,
      (v4Int >>> 8) & 0xff,
      v4Int & 0xff,
    ].join('.');
    return isBlockedIpv4(v4Str);
  }

  return IPV6_BLOCKED_CIDRS.some(({ base, mask }) => (value & mask) === base);
};

export const isBlockedIp = (rawIp) => {
  if (typeof rawIp !== 'string') return true;
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(cleaned);
  if (version === 4) return isBlockedIpv4(cleaned);
  if (version === 6) return isBlockedIpv6(cleaned);
  return true;
};

export const stripIpv6Brackets = (hostname) =>
  hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;

export const isBlockedHostname = (rawHostname) => {
  if (typeof rawHostname !== 'string' || !rawHostname.trim()) return true;
  const hostname = stripIpv6Brackets(rawHostname.trim().toLowerCase()).replace(/\.$/, '');
  if (!hostname) return true;
  if (BLOCKED_HOSTNAMES.has(hostname)) return true;
  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
};

/**
 * Synchronous validation for URL syntax and obviously forbidden hostnames or IP literals.
 * Used at destination creation/update time (without requiring live DNS).
 */
export const parseAndValidateDestinationUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'url is required' };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Destination URL must use http or https protocol' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Destination URL must not contain embedded credentials' };
  }

  const host = stripIpv6Brackets(parsed.hostname);
  if (!host) {
    return { valid: false, error: 'Destination URL must include a valid hostname' };
  }

  if (isBlockedHostname(host)) {
    return { valid: false, error: 'Destination hostname is not allowed' };
  }

  if (net.isIP(host) !== 0 && isBlockedIp(host)) {
    return { valid: false, error: 'Destination IP address is not allowed' };
  }

  const normalized = parsed.toString();
  if (normalized.length > MAX_URL_LENGTH) {
    return {
      valid: false,
      error: `Destination URL must not exceed ${MAX_URL_LENGTH} characters`,
    };
  }

  return { valid: true, url: normalized, parsed };
};

/**
 * Resolve DNS records for a destination URL and validate EVERY resolved IP.
 * Returns the parsed URL plus the pinned IP address and family to prevent DNS rebinding.
 */
export const resolveAndValidateUrl = async (rawUrl, options = {}) => {
  const lookupFn = options.lookup || dns.lookup;
  const check = parseAndValidateDestinationUrl(rawUrl);
  if (!check.valid) {
    throw new SsrfError(check.error);
  }

  const parsed = check.parsed;
  const hostname = stripIpv6Brackets(parsed.hostname);
  const literalFamily = net.isIP(hostname);

  if (literalFamily !== 0) {
    if (isBlockedIp(hostname)) {
      throw new SsrfError('Destination IP address is not allowed');
    }
    return {
      url: parsed,
      hostname,
      address: hostname,
      family: literalFamily,
    };
  }

  let records;
  try {
    records = await lookupFn(hostname, { all: true, verbatim: true });
  } catch {
    throw new SsrfError('DNS resolution failed for destination host', 'DNS_FAILURE');
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SsrfError('DNS resolution returned no addresses for destination host', 'DNS_FAILURE');
  }

  for (const record of records) {
    if (!record || typeof record.address !== 'string' || isBlockedIp(record.address)) {
      throw new SsrfError(
        'Destination resolves to a forbidden IP address',
        'SSRF_IP_BLOCKED'
      );
    }
  }

  const selected = records[0];
  const family = net.isIP(selected.address);
  if (family === 0) {
    throw new SsrfError('Destination resolved to an invalid IP address', 'SSRF_IP_BLOCKED');
  }

  return {
    url: parsed,
    hostname,
    address: selected.address,
    family,
  };
};

const createPinnedLookup = (pinnedAddress, pinnedFamily) => {
  return (_hostname, opts, callback) => {
    const cb = typeof opts === 'function' ? opts : callback;
    const returnAll = typeof opts === 'object' && opts !== null && opts.all === true;

    if (returnAll) {
      cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
    } else {
      cb(null, pinnedAddress, pinnedFamily);
    }
  };
};

/**
 * Send an HTTP/HTTPS request pinned directly to a pre-validated IP address.
 * Never performs a second DNS lookup, never follows redirects, enforces timeouts,
 * and caps response bytes read.
 */
export const sendPinnedRequest = ({
  url,
  hostname,
  address,
  family,
  method = 'POST',
  headers = {},
  body = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) => {
  const parsedUrl = url instanceof URL ? url : new URL(url);
  const resolvedHost = hostname || stripIpv6Brackets(parsedUrl.hostname);
  const isHttps = parsedUrl.protocol === 'https:';
  const transport = isHttps ? https : http;
  const effectiveTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  const bodyBuffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const port = parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80;

  return new Promise((resolve) => {
    let settled = false;
    let totalTimer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (totalTimer) clearTimeout(totalTimer);
      resolve(result);
    };

    const requestOptions = {
      protocol: parsedUrl.protocol,
      hostname: resolvedHost,
      port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method,
      headers: {
        ...headers,
        Host: parsedUrl.host,
        'Content-Length': bodyBuffer.length,
      },
      agent: false,
      timeout: effectiveTimeout,
      lookup: createPinnedLookup(address, family),
      ...(isHttps
        ? {
            servername: resolvedHost,
            rejectUnauthorized: true,
          }
        : {}),
    };

    const req = transport.request(requestOptions, (res) => {
      const statusCode = res.statusCode ?? null;

      // Explicitly block all HTTP redirect responses (never follow Location)
      if (statusCode !== null && statusCode >= 300 && statusCode < 400) {
        res.destroy();
        req.destroy();
        finish({
          ok: false,
          httpStatus: statusCode,
          responseBodySnippet: null,
          errorMessage: `Redirect responses are blocked (HTTP ${statusCode})`,
        });
        return;
      }

      const chunks = [];
      let bytesRead = 0;

      res.on('data', (chunk) => {
        if (bytesRead >= MAX_RESPONSE_READ_BYTES) {
          res.destroy();
          return;
        }
        const remaining = MAX_RESPONSE_READ_BYTES - bytesRead;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        chunks.push(slice);
        bytesRead += slice.length;
        if (bytesRead >= MAX_RESPONSE_READ_BYTES) {
          res.destroy();
        }
      });

      const finalizeResponse = () => {
        const rawSnippet = Buffer.concat(chunks).toString('utf8').trim();
        const snippet = rawSnippet ? rawSnippet.slice(0, MAX_SNIPPET_LENGTH) : null;
        const ok = statusCode !== null && statusCode >= 200 && statusCode < 300;
        finish({
          ok,
          httpStatus: statusCode,
          responseBodySnippet: snippet,
          errorMessage: ok ? null : `Destination responded with HTTP ${statusCode}`,
        });
      };

      res.on('end', finalizeResponse);
      res.on('close', finalizeResponse);
      res.on('error', (err) => {
        finish({
          ok: false,
          httpStatus: statusCode,
          responseBodySnippet: null,
          errorMessage: err.message || 'Response stream error',
        });
      });
    });

    // Socket idle / connection timeout
    req.setTimeout(effectiveTimeout, () => {
      req.destroy(new Error(`Request timed out after ${effectiveTimeout}ms`));
    });

    // Overall wall-clock timeout (protects against slow trickle responses)
    totalTimer = setTimeout(() => {
      req.destroy(new Error(`Request timed out after ${effectiveTimeout}ms`));
    }, effectiveTimeout);

    req.on('error', (err) => {
      finish({
        ok: false,
        httpStatus: null,
        responseBodySnippet: null,
        errorMessage: (err.message || 'Outbound request failed').slice(0, MAX_SNIPPET_LENGTH),
      });
    });

    if (bodyBuffer.length > 0) {
      req.write(bodyBuffer);
    }
    req.end();
  });
};

/**
 * Full SSRF-protected outbound request: resolves DNS, validates every returned IP,
 * and connects directly to the pinned validated IP with redirects blocked and timeouts enforced.
 */
export const safeHttpRequest = async ({
  url,
  method = 'POST',
  headers = {},
  body = '',
  timeoutMs = Number(process.env.DELIVERY_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  lookup,
}) => {
  const resolved = await resolveAndValidateUrl(url, { lookup });
  return sendPinnedRequest({
    url: resolved.url,
    hostname: resolved.hostname,
    address: resolved.address,
    family: resolved.family,
    method,
    headers,
    body,
    timeoutMs,
  });
};
