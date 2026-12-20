/**
 * OAuth2 token management and revocation. Every `oauth2` snake_case wire name stays here and in
 * `fake.ts`.
 */

import {
  asLiteral,
  asNonEmptyString,
  asNonNegativeInteger,
  DecodeFailure,
  fieldOf,
  readFields,
  type Decoder,
} from './decoding.js';
import { abortedError, isPaylovApiError, PaylovApiError, PaylovProtocolError } from './errors.js';
import { endpointName } from './endpoint.js';
import { untilAborted, type ClientLifecycle } from './lifecycle.js';
import { callHookSafely } from './http.js';
import type {
  AuthorizationContext,
  AuthProvider,
  HttpClient,
  PaylovAuthState,
  PaylovLogger,
} from './types.js';

export const ENDPOINTS = {
  token: { method: 'POST', route: '/merchant/oauth2/token/', shape: 'flat', effect: 'write' },
  revoke: { method: 'POST', route: '/merchant/oauth2/revoke/', shape: 'flat', effect: 'write' },
} as const;
const REVOKE_ENDPOINT = endpointName(ENDPOINTS.revoke);
const REFRESH_MARGIN_MS = 60_000;
/** Used when a token-endpoint 429 carries no usable `Retry-After` delay. */
const DEFAULT_COOL_DOWN_SECONDS = 60;
const OK: PaylovAuthState = { kind: 'ok' };

interface TokenManagerConfig {
  /** A transport with neither an `AuthProvider` nor the lifecycle: revoke must run after close. */
  readonly http: HttpClient;
  readonly lifecycle: ClientLifecycle;
  readonly consumerKey: string;
  readonly consumerSecret: string;
  readonly username: string;
  readonly password: string;
  readonly logger?: PaylovLogger | undefined;
  /** Test seam for deterministic expiry and cool-down; not in the public client config. */
  readonly now?: () => number;
}

interface TokenSet {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Epoch milliseconds. */
  readonly accessExpiresAt: number;
  readonly refreshExpiresAt: number;
}

interface CoolDown {
  /** Epoch milliseconds. */
  readonly until: number;
  readonly error: PaylovApiError | PaylovProtocolError;
}

function ignore(): void {
  // A failed revocation or an abandoned wait still leaves the client closed.
}

/** Never surfaced: `close()` swallows it. */
function abandonedClose(): Error {
  return abortedError(REVOKE_ENDPOINT, false);
}

/** A token-endpoint 429, enveloped or not: temporary, whatever code it carries. */
function isRateLimited(error: unknown): error is PaylovApiError | PaylovProtocolError {
  return (
    (error instanceof PaylovApiError || error instanceof PaylovProtocolError) &&
    error.httpStatus === 429
  );
}

/**
 * The gateway's verdict on a grant's credentials: `invalid_grant` at HTTP 401, the only status it
 * is documented and recorded with. At any other status, a 429 included, it is no verdict.
 */
function isRejectedGrant(error: unknown): error is PaylovApiError {
  return isPaylovApiError(error, 'invalid_grant') && error.httpStatus === 401;
}

export function basicAuthHeader(login: string, password: string): string {
  return `Basic ${new TextEncoder().encode(`${login}:${password}`).toBase64()}`;
}

/**
 * A lifetime in seconds as the epoch-ms deadline from `issuedAt`. No upper cap: 3600 / 2592000
 * are today's values, and a guessed cap would fail every login if Paylov changed them. Only a
 * zero or unsafe deadline is rejected.
 */
function deadlineFrom(issuedAt: number): Decoder<number> {
  return (value, path) => {
    const lifetime = asNonNegativeInteger(value, path);
    const ms = issuedAt + lifetime * 1000;
    if (lifetime === 0 || !Number.isSafeInteger(ms)) throw new DecodeFailure(path);
    return ms;
  };
}

/**
 * Lifetimes count from when the response is decoded. Failures name the field, never its value:
 * the same body holds the tokens.
 */
function decodeTokenSet(now: () => number): Decoder<TokenSet> {
  return (value, path) => {
    const asDeadline = deadlineFrom(now());
    const field = readFields(value, path);
    // Every recorded grant sends exactly `Bearer`, the scheme the SDK then sends.
    field('token_type', asLiteral('Bearer'));
    return {
      accessToken: field('access_token', asNonEmptyString),
      refreshToken: field('refresh_token', asNonEmptyString),
      accessExpiresAt: field('expires_in', asDeadline),
      refreshExpiresAt: field('refresh_expires_in', asDeadline),
    };
  };
}

/** The recorded acknowledgement `{"status": "success"}`; anything else logs as malformed. */
const decodeRevoked: Decoder<'success'> = fieldOf('status', asLiteral('success'));

/**
 * Lazy, process-local, single-flight credential manager. It refreshes 60 s before expiry and
 * adopts each new pair at once, because a refresh rotates the refresh token.
 *
 * - A token-endpoint HTTP 429 starts a cool-down, whatever its body holds, `invalid_grant`
 *   included; until it ends `authorize()` starts no grant. It takes precedence over the two rules
 *   below.
 * - A refresh rejected with a 401 `invalid_grant` falls back to one password grant. Nothing else
 *   does: `invalid_client`, a 429 or a connection failure would fail the password grant too, and
 *   failed password attempts lock the merchant account.
 * - A 401 `invalid_grant` on the password grant is latched: every later `authorize()` rethrows it
 *   without I/O. A bare 401/403 (a proxy) or `invalid_grant` at another status is not a
 *   credential verdict and does not.
 * - A renewal that fails or is cooling down hands out the current access token until it expires,
 *   unless the client is locked or closed. If a refresh whose answer was lost already superseded
 *   that token, the 401 replay recovers.
 * - A rejected grant keeps the newest access token, which may still authorize, for `close()` to
 *   revoke.
 */
export class TokenManager implements AuthProvider {
  readonly #config: TokenManagerConfig;
  readonly #lifecycle: ClientLifecycle;
  readonly #now: () => number;

  #tokens: TokenSet | undefined;
  #generation = 0;
  #grant: Promise<AuthorizationContext> | undefined;
  #rejectedPassword: PaylovApiError | undefined;
  #coolDown: CoolDown | undefined;
  #closing: Promise<void> | undefined;

  constructor(config: TokenManagerConfig) {
    this.#config = config;
    this.#lifecycle = config.lifecycle;
    this.#now = config.now ?? Date.now;
  }

  /** Callers race the shared grant against their own signal; this never takes one. */
  async authorize(): Promise<AuthorizationContext> {
    this.#lifecycle.assertOpen();
    if (this.#rejectedPassword !== undefined) throw this.#rejectedPassword;
    const fresh = this.#usableContext(REFRESH_MARGIN_MS);
    if (fresh !== undefined) return fresh;
    try {
      return await this.#renew();
    } catch (error) {
      return this.#currentOr(error);
    }
  }

  /** No I/O: whether a new token can be obtained, not whether the current one still works. */
  state(): PaylovAuthState {
    const error = this.#rejectedPassword;
    if (error !== undefined) return { kind: 'locked', error };
    const coolDown = this.#activeCoolDown();
    if (coolDown !== undefined) {
      return { kind: 'rate_limited', until: new Date(coolDown.until) };
    }
    return OK;
  }

  /** Expires only the access token of that generation, keeping the cheaper refresh grant. */
  invalidate(generation: number): void {
    const tokens = this.#tokens;
    if (tokens !== undefined && generation === this.#generation) {
      this.#tokens = { ...tokens, accessExpiresAt: 0 };
    }
  }

  /**
   * Closes the lifecycle, waits for an in-flight grant to settle, then revokes the newest access
   * token held. Concurrent calls share one revocation; the signal abandons only this wait. Never
   * rejects: the revoke attempt's logger events report a failed revocation.
   */
  async close(signal?: AbortSignal): Promise<void> {
    this.#closing ??= this.#closeAndRevoke();
    await untilAborted(this.#closing, signal, abandonedClose).catch(ignore);
  }

  #activeCoolDown(): CoolDown | undefined {
    const coolDown = this.#coolDown;
    return coolDown !== undefined && this.#now() < coolDown.until ? coolDown : undefined;
  }

  /** The access token held, while it has more than `marginMs` left. */
  #usableContext(marginMs: number): AuthorizationContext | undefined {
    const tokens = this.#tokens;
    return tokens !== undefined && this.#now() < tokens.accessExpiresAt - marginMs
      ? this.#context(tokens)
      : undefined;
  }

  /** The unexpired access token after a renewal failed with `error`, else throws `error`. */
  #currentOr(error: unknown): AuthorizationContext {
    const isRefused = this.#lifecycle.closed || this.#rejectedPassword !== undefined;
    const current = isRefused ? undefined : this.#usableContext(0);
    if (current === undefined) throw error;
    return current;
  }

  /** A new token from the shared grant, or the cool-down's error without I/O. */
  async #renew(): Promise<AuthorizationContext> {
    const coolDown = this.#activeCoolDown();
    if (coolDown !== undefined) throw coolDown.error;
    return await this.#sharedGrant();
  }

  #sharedGrant(): Promise<AuthorizationContext> {
    if (this.#grant !== undefined) return this.#grant;
    // Registered before the grant starts: its request hook may call close(), which must await it.
    const grant = Promise.withResolvers<AuthorizationContext>();
    this.#grant = grant.promise;
    // Cleared before waiters resume, on failure too, so one failed grant poisons no later caller.
    void this.#refreshOrLogin()
      .finally(() => {
        this.#grant = undefined;
      })
      .then(grant.resolve, grant.reject);
    return grant.promise;
  }

  async #refreshOrLogin(): Promise<AuthorizationContext> {
    const tokens = this.#tokens;
    if (tokens !== undefined && this.#now() < tokens.refreshExpiresAt) {
      try {
        return await this.#requestTokens({
          grant_type: 'refresh_token',
          refresh_token: tokens.refreshToken,
        });
      } catch (error) {
        if (!isRejectedGrant(error)) throw error;
        this.#tokens = { ...tokens, refreshExpiresAt: 0 };
      }
    }
    this.#lifecycle.assertOpen();
    try {
      return await this.#requestTokens({
        grant_type: 'password',
        username: this.#config.username,
        password: this.#config.password,
      });
    } catch (error) {
      if (isRejectedGrant(error)) this.#lock(error);
      throw error;
    }
  }

  async #requestTokens(body: Readonly<Record<string, string>>): Promise<AuthorizationContext> {
    const { http, consumerKey, consumerSecret } = this.#config;
    let tokens: TokenSet;
    try {
      tokens = await http.request(
        ENDPOINTS.token,
        { headers: { authorization: basicAuthHeader(consumerKey, consumerSecret) }, body },
        decodeTokenSet(this.#now),
      );
    } catch (error) {
      if (isRateLimited(error)) this.#startCoolDown(error);
      throw error;
    }
    // Held even after a close, so the revocation targets the newest token; never handed out.
    this.#tokens = tokens;
    this.#generation += 1;
    this.#lifecycle.assertOpen();
    return this.#context(tokens);
  }

  #lock(error: PaylovApiError): void {
    this.#rejectedPassword = error;
    this.#announce({ kind: 'locked', error });
  }

  #startCoolDown(error: PaylovApiError | PaylovProtocolError): void {
    const seconds = error.retryAfterSeconds ?? DEFAULT_COOL_DOWN_SECONDS;
    const until = this.#now() + seconds * 1000;
    this.#coolDown = { until, error };
    this.#announce({ kind: 'rate_limited', until: new Date(until) });
  }

  #announce(state: Exclude<PaylovAuthState, { readonly kind: 'ok' }>): void {
    const logger = this.#config.logger;
    if (logger?.onAuthStateChange !== undefined) {
      callHookSafely(() => logger.onAuthStateChange?.(state));
    }
  }

  async #closeAndRevoke(): Promise<void> {
    this.#lifecycle.close();
    await this.#grant?.catch(() => undefined);
    const accessToken = this.#tokens?.accessToken;
    this.#tokens = undefined;
    if (accessToken === undefined) return;
    // Revoke is sent without `Authorization`, the only form that succeeded on every DEV day. A
    // failed or unacknowledged revocation leaves the token valid until it expires, and the caller
    // nothing to do: only its response event reports it.
    await this.#config.http
      .request(ENDPOINTS.revoke, { body: { token: accessToken } }, decodeRevoked)
      .catch(ignore);
  }

  #context(tokens: TokenSet): AuthorizationContext {
    return { header: `Bearer ${tokens.accessToken}`, generation: this.#generation };
  }
}
