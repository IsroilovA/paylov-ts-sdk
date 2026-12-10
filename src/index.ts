/** The package root entry point; with `testing.ts` (`/testing`), the only public modules. */

// Client
export { PaylovClient, type PaylovClientConfig } from './client.js';
export type { GatewayResource } from './gateway/resource.js';
export type { CardsResource } from './cards/resource.js';
export type { PaymentsResource } from './payments/resource.js';
export type { TransactionsResource } from './transactions/resource.js';
export type { HoldsResource } from './holds/resource.js';
export type { SplitsResource } from './splits/resource.js';
export type { FiscalizationResource } from './fiscalization/resource.js';
export type { SubMerchantsResource } from './subMerchants/resource.js';
export type * from './gateway/types.js';
export type * from './cards/types.js';
export type * from './payments/types.js';
export type * from './transactions/types.js';
export type * from './holds/types.js';
export type * from './splits/types.js';
export type * from './fiscalization/types.js';
export type * from './subMerchants/types.js';

// Decisions over reads
export { readHoldState } from './holds/state.js';
export { readRefundState } from './transactions/state.js';

// Standalone surfaces
export { PaylovOnboarding } from './onboarding/client.js';
export type * from './onboarding/types.js';
export { PaylovWebhookReceiver } from './webhooks/receiver.js';
export type * from './webhooks/types.js';

// Shared public types
export type { FiscalReceipt, FiscalReceiptRegistered } from './shared/fiscalReceipts.js';
export type { FiscalReceiptItem, FiscalReceiptItemBase } from './shared/receiptItems.js';
export type { TransactionReference } from './shared/transactions.js';
export type {
  FetchLike,
  PaylovAuthState,
  PaylovCallOptions,
  PaylovHttpMethod,
  PaylovJsonObject,
  PaylovJsonValue,
  PaylovLogger,
  PaylovLoggerRequestEvent,
  PaylovLoggerResponseEvent,
  PaylovTransportConfig,
} from './core/types.js';

// Errors
export {
  PaylovInputError,
  PaylovClientClosedError,
  PaylovApiError,
  PaylovProtocolError,
  PaylovConnectionError,
  isPaylovError,
  isPaylovApiError,
  isPaylovOutcomeUnknown,
} from './core/errors.js';
export type {
  PaylovError,
  PaylovConnectionErrorCode,
  PaylovErrorDiagnostic,
  PaylovErrorKind,
  PaylovInputErrorCode,
  PaylovInputRule,
  PaylovProtocolErrorCode,
} from './core/errors.js';
export type { PaylovErrorCode, PaylovKnownErrorCode } from './core/errorCodes.js';

// Money
export { formatSum, sumToTiyin } from './core/money.js';
