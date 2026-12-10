/** Compile-time contracts for the package root: client, standalone surfaces, errors and money. */

import {
  formatSum,
  isPaylovApiError,
  isPaylovError,
  isPaylovOutcomeUnknown,
  PaylovApiError,
  PaylovClient,
  PaylovClientClosedError,
  PaylovConnectionError,
  PaylovInputError,
  PaylovOnboarding,
  PaylovProtocolError,
  sumToTiyin,
  type CardsResource,
  type FiscalizationResource,
  type FiscalReceiptItem,
  type GatewayResource,
  type PaylovAuthState,
  type HoldsResource,
  type PaylovCallOptions,
  type PaylovClientConfig,
  type PaylovError,
  type PaylovErrorCode,
  type PaylovErrorDiagnostic,
  type PaylovErrorKind,
  type PaylovHttpMethod,
  type PaylovInputErrorCode,
  type PaylovInputRule,
  type PaylovJsonObject,
  type PaylovKnownErrorCode,
  type PaylovLogger,
  type PaylovLoggerRequestEvent,
  type PaylovLoggerResponseEvent,
  type PaylovTransportConfig,
  type PaymentsResource,
  type SplitsResource,
  type SubMerchantsResource,
  type TransactionReference,
  type TransactionsResource,
} from '../../src/index.js';
import { consume } from './exact.js';

declare const paylovConsumerKey: string;
declare const paylovConsumerSecret: string;
declare const paylovUsername: string;
declare const paylovPassword: string;

const config = {
  baseUrl: 'https://gateway.example',
  consumerKey: paylovConsumerKey,
  consumerSecret: paylovConsumerSecret,
  username: paylovUsername,
  password: paylovPassword,
  timeoutMs: 10_000,
} satisfies PaylovClientConfig;

// Client and namespaces
const client = new PaylovClient(config);
const namespaces: {
  gateway: GatewayResource;
  cards: CardsResource;
  payments: PaymentsResource;
  transactions: TransactionsResource;
  holds: HoldsResource;
  splits: SplitsResource;
  fiscalization: FiscalizationResource;
  subMerchants: SubMerchantsResource;
} = client;
consume(namespaces);
// @ts-expect-error namespaces are fixed at construction
client.cards = namespaces.cards;
const options: PaylovCallOptions = { signal: AbortSignal.timeout(5_000) };
const closed: Promise<void> = client.close(options);
void closed;
// @ts-expect-error required credentials cannot be omitted
consume(new PaylovClient({ baseUrl: 'https://gateway.example' }));
// @ts-expect-error retries are not configurable
consume(new PaylovClient({ ...config, maxRetries: 3 }));
// @ts-expect-error call options carry only an AbortSignal
void client.close({ signal: 'soon' });

// Auth state
const authState: PaylovAuthState = client.getAuthState();
if (authState.kind === 'locked') consume(authState.error.code);
if (authState.kind === 'rate_limited') consume(authState.until.getTime());
// @ts-expect-error the ok state carries nothing
consume(authState.error);

const transport: PaylovTransportConfig = config;
consume(transport);

// Standalone surfaces
consume(new PaylovOnboarding({ baseUrl: 'https://dev.gw.paylov.uz' }));
// @ts-expect-error the credential-free surfaces take no merchant credentials
consume(new PaylovOnboarding({ baseUrl: 'https://dev.gw.paylov.uz', password: paylovPassword }));

// Shared public types
const account: PaylovJsonObject = { order_id: 'A-1001', lines: [1, 2], meta: { gift: true } };
consume(account);
// @ts-expect-error JSON objects hold JSON values only
const nonJson: PaylovJsonObject = { at: new Date() };
consume(nonJson);
const tinItem: FiscalReceiptItem = {
  title: 'item',
  priceTiyin: 100,
  count: 1,
  code: 'code',
  vatPercent: 12,
  packageCode: 'package',
  tin: '123456789',
};
const discounted: FiscalReceiptItem = { ...tinItem, discountTiyin: 50 };
consume(discounted);
// @ts-expect-error a discount is a tiyin number
const textDiscount: FiscalReceiptItem = { ...tinItem, discountTiyin: '50' };
consume(textDiscount);
// @ts-expect-error an item carries tin XOR pinfl, never both
const itemWithBoth: FiscalReceiptItem = { ...tinItem, pinfl: '12345678901234' };
consume(itemWithBoth);

declare const transactionId: string;
const reference: TransactionReference = { transactionId };
consume(reference);

// Logger events
const logger: PaylovLogger = {
  onRequest: (event: PaylovLoggerRequestEvent) => {
    consume(event.method, event.endpoint, event.attempt);
  },
  onResponse: (event: PaylovLoggerResponseEvent) => {
    consume(event.httpStatus);
    return Promise.resolve();
  },
  onAuthStateChange: (state) => {
    // @ts-expect-error a change is never to ok
    if (state.kind === 'ok') consume(state);
  },
};
consume(logger);
declare const requestEvent: PaylovLoggerRequestEvent;
// @ts-expect-error logger events are metadata only
consume(requestEvent.body);
// @ts-expect-error logger events do not expose headers
consume(requestEvent.headers);
const loggedMethod: PaylovHttpMethod = requestEvent.method;
consume(loggedMethod);
declare const responseEvent: PaylovLoggerResponseEvent;
// Logged codes autocomplete like error codes; unknown gateway codes still type.
const loggedCode: PaylovErrorCode | undefined = responseEvent.errorCode;
consume(loggedCode);
// @ts-expect-error the gateway uses no other HTTP method
const patch: PaylovHttpMethod = 'PATCH';
consume(patch);

// Errors and guards
declare const caught: unknown;
if (isPaylovError(caught)) {
  const kind: PaylovErrorKind = caught.kind;
  const diagnostic: PaylovErrorDiagnostic = caught.toJSON();
  consume(kind, diagnostic);
  switch (caught.kind) {
    case 'input': {
      const rule: PaylovInputRule = caught.rule;
      const field: string | undefined = caught.field;
      consume(rule, field, caught.name satisfies 'PaylovInputError');
      break;
    }
    case 'closed':
      consume(
        caught.code satisfies 'sdk_client_closed',
        caught.name satisfies 'PaylovClientClosedError',
      );
      break;
    case 'api':
      consume(caught.httpStatus, caught.fields, caught.retryAfterSeconds);
      consume(caught.isOutcomeUnknown satisfies boolean);
      // @ts-expect-error the outcome has one field, isOutcomeUnknown
      consume(caught.isUnsettled);
      break;
    case 'protocol':
      consume(
        caught.httpStatus,
        caught.path,
        caught.retryAfterSeconds satisfies number | undefined,
        caught.isOutcomeUnknown satisfies boolean,
      );
      break;
    case 'connection': {
      const code: 'sdk_timeout' | 'sdk_network_error' | 'sdk_aborted' = caught.code;
      const isSent: boolean = caught.isSent;
      consume(code, isSent, caught.timeoutMs, caught.isOutcomeUnknown satisfies boolean);
      break;
    }
    default: {
      const exhaustive: never = caught;
      consume(exhaustive);
    }
  }
  // @ts-expect-error only API errors carry gateway field paths
  consume(caught.fields);
}
const outcomeUnknown: boolean = isPaylovOutcomeUnknown(caught);
consume(outcomeUnknown);
// A caller-built error states its outcome; it defaults to known.
consume(
  new PaylovApiError({
    code: 'server_error',
    httpStatus: 503,
    endpoint: 'POST /merchant/receipts/pay/',
    isOutcomeUnknown: true,
  }),
);
if (isPaylovApiError(caught)) {
  const code: PaylovErrorCode = caught.code;
  const fields: readonly string[] | undefined = caught.fields;
  const retryAfterSeconds: number | undefined = caught.retryAfterSeconds;
  consume(code, fields, retryAfterSeconds, caught.httpStatus, caught.endpoint);
  // @ts-expect-error the SDK derives no sub-reason from gateway messages or statuses
  consume(caught.reason);
  // @ts-expect-error gateway diagnostic data is not a public channel
  consume(caught.data);
}
if (isPaylovApiError(caught, 'insufficient_funds', 'card_not_found')) {
  const code: 'insufficient_funds' | 'card_not_found' = caught.code;
  consume(code);
}
// @ts-expect-error the narrowing overload accepts known gateway codes only
void isPaylovApiError(caught, 'sdk_timeout');
// @ts-expect-error the narrowing overload accepts known gateway codes only
void isPaylovApiError(caught, 'some_future_code');
const knownCode: PaylovKnownErrorCode = 'permission_denied';
// An unknown gateway code still types: the code union stays open.
const futureCode: PaylovErrorCode = 'some_future_code';
consume(knownCode, futureCode);
// @ts-expect-error a closed client is its own kind, not an input error
const closedAsInput: PaylovInputErrorCode = 'sdk_client_closed';
consume(closedAsInput);
const errorClasses: (new (...args: never[]) => PaylovError)[] = [
  PaylovInputError,
  PaylovClientClosedError,
  PaylovApiError,
  PaylovProtocolError,
  PaylovConnectionError,
];
consume(errorClasses);

// Money
const tiyin: number = sumToTiyin('12.50');
const display: string = formatSum(tiyin);
consume(display);
// @ts-expect-error formatSum takes integer tiyin, not a decimal string
void formatSum('12.50');
