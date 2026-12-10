import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { isBlockedAddress, validateUrl, createSafeFetch, safeFetch, UnsafeUrlError } from '@/lib/server/safeFetch';

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1',
    '::ffff:127.0.0.1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe',
  ])('blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (ip) =>
    expect(isBlockedAddress(ip)).toBe(false));
});

describe('validateUrl', () => {
  it.each([
    'file:///etc/passwd', 'ftp://example.com', 'gopher://example.com', 'http://user:pw@example.com',
    'http://example.com:8080', 'http://localhost', 'http://foo.localhost', 'http://metadata.google.internal',
    'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://127.0.0.1/', 'http://2130706433/',
  ])('rejects %s', (url) => expect(() => validateUrl(url)).toThrow(UnsafeUrlError));

  it('accepts public http(s) URLs', () => {
    expect(validateUrl('https://example.com/contact').hostname).toBe('example.com');
  });
});

describe('safeFetch', () => {
  let server;
  let port;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/redirect-metadata') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
        return res.end();
      }
      if (req.url === '/redirect-loop') {
        res.writeHead(302, { Location: '/redirect-loop' });
        return res.end();
      }
      if (req.url === '/big') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end('x'.repeat(5000));
      }
      if (req.url === '/slow') return setTimeout(() => res.end('late'), 2000);
      if (req.url === '/drip') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        const t = setInterval(() => res.write('x'), 100);
        return setTimeout(() => { clearInterval(t); res.end(); }, 3000);
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<a href="mailto:hello@acme.test">mail</a>');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  afterAll(() => server.close());

  // Test fetcher that lets 127.0.0.1 through (so we can run a local server) but
  // still enforces every other rule.
  const testFetch = createSafeFetch({ isBlocked: (ip) => ip !== '127.0.0.1' && isBlockedAddress(ip), allowAnyPort: true });

  it('refuses loopback with the default policy', async () => {
    await expect(safeFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(UnsafeUrlError);
  });

  it('refuses hostnames that resolve to private addresses', async () => {
    const f = createSafeFetch({ resolve: (_h, _o, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }]) });
    await expect(f('http://internal.example.com/')).rejects.toThrow(UnsafeUrlError);
  });

  it('fetches an allowed page', async () => {
    const res = await testFetch(`http://127.0.0.1:${port}/`);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('hello@acme.test');
  });

  it('re-validates redirects', async () => {
    const strictRedirects = createSafeFetch({ isBlocked: (ip) => ip !== '127.0.0.1' && isBlockedAddress(ip), allowAnyPort: true });
    await expect(strictRedirects(`http://127.0.0.1:${port}/redirect-metadata`)).rejects.toThrow();
  });

  it('caps redirects', async () => {
    await expect(testFetch(`http://127.0.0.1:${port}/redirect-loop`)).rejects.toThrow(/Too many redirects/);
  });

  it('caps response size', async () => {
    const res = await testFetch(`http://127.0.0.1:${port}/big`, { maxBytes: 1000 });
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBeLessThanOrEqual(1000);
  });

  it('enforces a hard deadline on slowly streamed bodies', async () => {
    const started = Date.now();
    await expect(testFetch(`http://127.0.0.1:${port}/drip`, { timeoutMs: 500 })).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('times out', async () => {
    await expect(testFetch(`http://127.0.0.1:${port}/slow`, { timeoutMs: 300 })).rejects.toThrow(/timed out/);
  });
});
