# Monitoring

The SDK reports nothing on its own and depends on no monitoring tool. It throws typed errors whose
`toJSON()` is safe to log, and calls your `logger` hooks with metadata only. Connect both to the
tool you already run; this page does it for Sentry with `@sentry/node` 11.

Sentry captures an uncaught `PaylovError` like any other error. An error you catch and handle
reaches Sentry only through `Sentry.captureException(error)`.

## Set up Sentry

Load this file before the application, with `node --import ./instrument.ts`:

```ts
// instrument.ts
import * as Sentry from '@sentry/node';
import { isPaylovError, isPaylovOutcomeUnknown, type PaylovError } from '@isroilov_an/paylov';

const paylovOrigin = 'https://gateway.example';

/** Answers for the end user, not incidents. Extend it with the codes your flow handles. */
const expectedCodes: ReadonlySet<string> = new Set([
  'insufficient_funds',
  'limit_exceeded',
  'do_not_honor',
  'invalid_otp',
  'otp_expired',
  'sdk_aborted',
  'sdk_client_closed',
]);

function isExpected(error: PaylovError): boolean {
  return !isPaylovOutcomeUnknown(error) && expectedCodes.has(error.code);
}

Sentry.init({
  dsn: sentryDsn,
  integrations: [
    Sentry.extraErrorDataIntegration(),
    Sentry.nativeNodeFetchIntegration({
      ignoreOutgoingRequests: (url) => url.startsWith(paylovOrigin),
    }),
  ],
  beforeSend(event, hint) {
    const error = hint.originalException;
    if (!isPaylovError(error)) return event;
    if (isExpected(error)) return null;
    event.fingerprint =
      error.code === 'invalid_grant' ? ['paylov', error.code] : ['{{ default }}', error.code];
    event.tags = {
      ...event.tags,
      'paylov.kind': error.kind,
      'paylov.code': error.code,
      'paylov.outcome_unknown': isPaylovOutcomeUnknown(error),
    };
    return event;
  },
});
```

- `extraErrorDataIntegration` attaches `error.toJSON()` to the event; Sentry omits those fields by
  default.
- `ignoreOutgoingRequests` keeps Paylov requests out of Sentry's own `fetch` instrumentation. That
  instrumentation records URLs, which hold your `userId`, card ids and transaction ids, and sends
  `sentry-trace` and `baggage` headers to Paylov. The logger below records the requests instead,
  without identifiers. Paylov requests then have no tracing spans.
- The fingerprint separates codes that Sentry would group together because they were thrown from the
  same line, and joins `invalid_grant` from every line into one issue: it is one credential problem.
- `beforeSend` drops expected errors even when you capture them yourself. An unknown outcome is
  always reported: money may have moved
  ([errors.md](errors.md#recovery-after-an-ambiguous-failure)).
- Sentry also records what your application gives it, such as incoming request data and console
  output. Keep card numbers and one-time codes out of both.

## Record requests and credential failures

Pass this `logger` in the client config ([setup.md](setup.md#create-the-client)):

```ts
import * as Sentry from '@sentry/node';
import type { PaylovLogger } from '@isroilov_an/paylov';

export const paylovLogger: PaylovLogger = {
  onResponse: (event) => {
    Sentry.addBreadcrumb({
      category: 'paylov',
      level: event.errorCode === undefined ? 'info' : 'warning',
      message: event.endpoint,
      data: { ...event },
    });
  },
  onAuthStateChange: (state) => {
    if (state.kind === 'locked') Sentry.captureException(state.error, { level: 'fatal' });
    else Sentry.captureMessage('Paylov token endpoint is rate limited', 'warning');
  },
};
```

- Alert on the `fatal` event: a locked client fails every call until you fix the credentials and
  construct a new one ([setup.md](setup.md#runtime-behavior)). Each later call you capture adds an
  event to the same issue.
- Do not capture errors from `onResponse`. It runs for every attempt, including ones the SDK
  retries, and cannot tell a handled decline from an incident.

## Choose what to report

| Failure                                                  | Report                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| `isPaylovOutcomeUnknown(error)`                          | Always, and reconcile                                       |
| `input`, `protocol`                                      | Yes: an integration bug or a changed gateway contract       |
| `api` with a code you do not handle                      | Yes                                                         |
| `api` with an end-user code such as `insufficient_funds` | No: show it to the user                                     |
| `connection` on a read                                   | Yes, with an alert threshold: the SDK already retried a GET |
| `sdk_aborted`, `sdk_client_closed` with a known outcome  | No: your own cancellation or shutdown                       |
