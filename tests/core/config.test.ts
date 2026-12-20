import { describe, expect, it } from 'vitest';

import { readSurfaceTransport } from '../../src/core/config.js';
import type { HttpClientConfig } from '../../src/core/http.js';
import { readConfig } from '../../src/core/params.js';
import { expectInputError } from '../helpers/asserts.js';

function noop(): void {
  // A function value for fetch.
}

const BASE_URL = 'https://api.paylov.test';

function transport(value: Record<string, unknown>): HttpClientConfig {
  return readSurfaceTransport(readConfig({ baseUrl: BASE_URL, ...value }, 'PaylovClient config'));
}

describe('readSurfaceTransport', () => {
  it('returns the origin and only the options given', () => {
    expect(transport({})).toEqual({ origin: BASE_URL });
    expect(transport({ timeoutMs: 5, fetch: noop })).toEqual({
      origin: BASE_URL,
      timeoutMs: 5,
      fetch: noop,
    });
  });

  it('reads baseUrl as a bare origin', () => {
    expect(transport({ baseUrl: ' https://API.paylov.test:8443/ ' }).origin).toBe(
      'https://api.paylov.test:8443',
    );
  });

  it.each([
    ['http://localhost:4010', 'http://localhost:4010'],
    ['http://LOCALHOST/', 'http://localhost'],
    ['http://127.0.0.1:4010', 'http://127.0.0.1:4010'],
    ['http://127.1:4010', 'http://127.0.0.1:4010'],
    ['http://127.255.0.9', 'http://127.255.0.9'],
    ['http://[::1]:4010', 'http://[::1]:4010'],
    ['http://[0:0:0:0:0:0:0:1]', 'http://[::1]'],
  ])('accepts cleartext http on the loopback host %s', (baseUrl, origin) => {
    expect(transport({ baseUrl }).origin).toBe(origin);
  });

  it.each([
    ['a public host', 'http://dev.gw.paylov.uz', 'must use https unless the host is loopback'],
    ['a localhost subdomain', 'http://app.localhost', 'must use https unless the host is loopback'],
    [
      'a domain under localhost',
      'http://localhost.example.com',
      'must use https unless the host is loopback',
    ],
    [
      'a domain embedding a loopback address',
      'http://127.0.0.1.nip.io',
      'must use https unless the host is loopback',
    ],
    [
      'userinfo before another host',
      'http://localhost@evil.test',
      'must use https unless the host is loopback',
    ],
    [
      'an IPv4-mapped loopback',
      'http://[::ffff:127.0.0.1]',
      'must use https unless the host is loopback',
    ],
    ['a private address', 'http://10.0.0.1', 'must use https unless the host is loopback'],
    [
      'userinfo on a loopback host',
      'http://user:secret@localhost',
      'must not include credentials, a query or a fragment',
    ],
    [
      'a path on a loopback host',
      'http://localhost:4010/merchant',
      'must be an origin without a path',
    ],
  ])('rejects http on %s', async (_label, baseUrl, message) => {
    const error = await expectInputError(() => transport({ baseUrl }), {
      code: 'sdk_config_error',
      field: 'baseUrl',
      rule: 'format',
    });
    expect(error.message).toBe(`PaylovClient config: baseUrl ${message}`);
  });

  it.each(['onRequest', 'onResponse', 'onAuthStateChange'])(
    'rejects a logger whose %s is not a function',
    async (hook) => {
      await expectInputError(() => transport({ logger: { [hook]: 'alert' } }), {
        code: 'sdk_config_error',
        field: `logger.${hook}`,
        rule: 'type',
      });
    },
  );

  it('keeps the caller’s logger, so class-based hooks keep their receiver', async () => {
    class CountingLogger {
      count = 0;

      onRequest(): void {
        this.count += 1;
      }
    }
    const logger = new CountingLogger();
    const read = transport({ logger }).logger;
    expect(read).toBe(logger);
    await read?.onRequest?.({ method: 'GET', endpoint: 'GET /merchant/status/', attempt: 1 });
    expect(logger.count).toBe(1);
  });
});
