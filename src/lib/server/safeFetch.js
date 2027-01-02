import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';

// Server-side fetch for user-supplied URLs (website scraping). Blocks private,
// loopback, link-local, metadata and other non-public destinations, re-validates
// every redirect, pins the validated IP for the connection (no DNS rebinding),
// and enforces timeouts and a response-size cap.

export class UnsafeUrlError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

const blockList = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([addr, prefix]) => blockList.addSubnet(addr, prefix, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
].forEach(([addr, prefix]) => blockList.addSubnet(addr, prefix, 'ipv6'));

const BLOCKED_HOSTNAMES = [/^localhost$/i, /\.localhost$/i, /\.local$/i, /\.internal$/i, /^metadata$/i];

export function isBlockedAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return blockList.check(address, 'ipv4');
  if (family === 6) {
    const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return blockList.check(mapped[1], 'ipv4');
    return blockList.check(address, 'ipv6');
  }
  return true;
}

function validateCandidateUrl(input, { isBlocked, allowAnyPort }) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('Only http and https URLs are allowed');
  if (url.username || url.password) throw new UnsafeUrlError('URLs with credentials are not allowed');
  if (!allowAnyPort && url.port && url.port !== '80' && url.port !== '443') throw new UnsafeUrlError('Only ports 80 and 443 are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.some((re) => re.test(host))) throw new UnsafeUrlError('Destination is not allowed');
  if (net.isIP(host) && isBlocked(host)) throw new UnsafeUrlError('Destination is not allowed');
  return url;
}

export function validateUrl(input) {
  return validateCandidateUrl(input, { isBlocked: isBlockedAddress, allowAnyPort: false });
}

export function createSafeFetch({ isBlocked = isBlockedAddress, resolve = dns.lookup, allowAnyPort = false } = {}) {
  const lookup = (hostname, options, callback) => {
    resolve(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err);
      if (!addresses.length || addresses.some((a) => isBlocked(a.address))) {
        return callback(new UnsafeUrlError('Destination is not allowed'));
      }
      if (options && options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    });
  };

  const requestOnce = (url, { headers, timeoutMs, maxBytes }) =>
    new Promise((resolvePromise, reject) => {
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(url, {
        method: 'GET',
        headers: { 'Accept-Encoding': 'identity', ...headers },
        lookup,
        timeout: timeoutMs,
      });
      const fail = (err) => { clearTimeout(deadline); reject(err); };
      const done = (value) => { clearTimeout(deadline); resolvePromise(value); };
      const deadline = setTimeout(() => req.destroy(new Error('Request timed out')), timeoutMs);
      req.on('timeout', () => req.destroy(new Error('Request timed out')));
      req.on('error', fail);
      req.on('response', (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return done({ status, location: res.headers.location, headers: res.headers });
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy();
            return done({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), truncated: true });
          }
          chunks.push(chunk);
        });
        res.on('end', () => done({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), truncated: false }));
        res.on('error', fail);
      });
      req.end();
    });

  return async function safeFetch(input, { headers = {}, timeoutMs = 8000, maxBytes = 1024 * 1024, maxRedirects = 3 } = {}) {
    let url = validateCandidateUrl(input, { isBlocked, allowAnyPort });
    const deadline = Date.now() + timeoutMs;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Request timed out');
      const res = await requestOnce(url, { headers, timeoutMs: remaining, maxBytes });
      if (!res.location) {
        return { url: url.toString(), status: res.status, ok: res.status >= 200 && res.status < 300, headers: res.headers, text: res.body, truncated: res.truncated };
      }
      const next = new URL(res.location, url);
      url = validateCandidateUrl(next.toString(), { isBlocked, allowAnyPort });
    }
    throw new UnsafeUrlError('Too many redirects');
  };
}

export const safeFetch = createSafeFetch();
