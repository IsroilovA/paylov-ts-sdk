/** Constructor configuration shared by the network surfaces: origin, timeout, fetch, logger. */

import { configError } from './errors.js';
import { isRecord } from './decoding.js';
import { MAX_GET_RETRIES, type HttpClientConfig } from './http.js';
import { everyLiteral, type Params } from './params.js';
import type { FetchLike, PaylovLogger, PaylovTransportConfig } from './types.js';

/** Node timers support at most a signed 32-bit millisecond delay. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Every hook, so a new one cannot be added without its check. */
const LOGGER_HOOKS = everyLiteral<keyof PaylovLogger>()([
  'onRequest',
  'onResponse',
  'onAuthStateChange',
]);

function isFetchLike(value: unknown): value is FetchLike {
  return typeof value === 'function';
}

/** The caller's own logger object is kept, so class-based hooks keep their receiver. */
function assertLogger(value: unknown): asserts value is PaylovLogger {
  if (!isRecord(value)) throw configError('logger must be an object', 'logger', 'type');
  for (const name of LOGGER_HOOKS) {
    const hook = value[name];
    if (hook !== undefined && typeof hook !== 'function') {
      throw configError(`logger.${name} must be a function`, `logger.${name}`, 'type');
    }
  }
}

/** The shared transport options from a configuration; only the options given. */
function readTransportConfig(config: Params): PaylovTransportConfig {
  const timeoutMs = config.optionalInteger('timeoutMs', { min: 1, max: MAX_TIMEOUT_MS });
  const maxGetRetries = config.optionalInteger('maxGetRetries', { min: 0, max: MAX_GET_RETRIES });
  const fetch = config.raw('fetch');
  if (fetch !== undefined && !isFetchLike(fetch)) {
    throw configError('fetch must be a function', 'fetch', 'type');
  }
  const logger = config.raw('logger');
  if (logger !== undefined) assertLogger(logger);
  return {
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxGetRetries !== undefined ? { maxGetRetries } : {}),
    ...(fetch !== undefined ? { fetch } : {}),
    ...(logger !== undefined ? { logger } : {}),
  };
}

/**
 * The transport of a network surface: its `baseUrl` origin and its transport options. Every path
 * starts with `/merchant/`, so a `.../merchant` base would request `/merchant/merchant/...`; every
 * call carries credentials, so cleartext is refused except on a loopback host, where it never leaves
 * the machine.
 */
export function readSurfaceTransport(config: Params): HttpClientConfig {
  return { origin: config.origin('baseUrl'), ...readTransportConfig(config) };
}
