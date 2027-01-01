import { afterEach, beforeEach, vi } from 'vitest';

import { createHttpClient, type HttpClientConfig } from '../../src/core/http.js';
import type {
  HttpClient,
  PaylovLogger,
  PaylovLoggerRequestEvent,
  PaylovLoggerResponseEvent,
} from '../../src/core/types.js';
import { createFakeFetch, type FakeResponseSpec } from './fakeFetch.js';

export const BASE_URL = 'https://api.paylov.test';

/**
 * Runs each test of the calling file or `describe` on a fake clock that jumps to the next timer, so
 * retry backoff takes no real time. `vi.setTimerTickMode('manual')` stops the clock for a test.
 * Request deadlines (`AbortSignal.timeout`) stay real.
 */
export function skipBackoff(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], fakeNodeBuiltins: true });
    vi.setTimerTickMode('nextTimerAsync');
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

interface RecordingLogger {
  readonly logger: PaylovLogger;
  readonly requests: PaylovLoggerRequestEvent[];
  readonly responses: PaylovLoggerResponseEvent[];
}

/**
 * A logger that records every event, so tests can assert metadata-only logging.
 *
 * @example
 * const { logger, requests } = recordingLogger();
 * const onboarding = new PaylovOnboarding({ baseUrl: BASE_URL, fetch: fetchImpl, logger });
 */
export function recordingLogger(): RecordingLogger {
  const requests: PaylovLoggerRequestEvent[] = [];
  const responses: PaylovLoggerResponseEvent[] = [];
  const logger: PaylovLogger = {
    onRequest: (event) => {
      requests.push(event);
    },
    onResponse: (event) => {
      responses.push(event);
    },
  };
  return { logger, requests, responses };
}

export interface ResourceHarness<R> {
  readonly resource: R;
  readonly http: HttpClient;
  readonly fetchImpl: ReturnType<typeof createFakeFetch>;
  /** Every logger event, so tests can assert metadata-only logging. */
  readonly requests: PaylovLoggerRequestEvent[];
  readonly responses: PaylovLoggerResponseEvent[];
}

/**
 * A resource over a scripted fetch without authentication and with a recording logger. Pass
 * `overrides` to replace any transport option.
 *
 * @example
 * const { resource, fetchImpl } = setupResource((http) => createHoldsResource(http, () => NOW), [
 *   wireResponse('holds/get.hold.wire.json'),
 * ]);
 * await resource.get({ transactionId });
 * expect(fetchImpl.calls[0]?.url).toBe(`${BASE_URL}/merchant/payment/hold/status/?transactionId=…`);
 */
export function setupResource<R>(
  factory: (http: HttpClient) => R,
  script: FakeResponseSpec[],
  overrides: Omit<Partial<HttpClientConfig>, 'origin'> = {},
): ResourceHarness<R> {
  const fetchImpl = createFakeFetch(script);
  const { logger, requests, responses } = recordingLogger();
  const http = createHttpClient({
    origin: BASE_URL,
    fetch: fetchImpl,
    logger,
    ...overrides,
  });
  return { resource: factory(http), http, fetchImpl, requests, responses };
}
