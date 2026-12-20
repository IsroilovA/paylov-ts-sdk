# @isroilov_an/paylov

Unofficial server-side TypeScript SDK for the [Paylov](https://paylov.uz) payment gateway
(Uzbekistan). Node 26.15.0+, ESM only, zero runtime dependencies.

> **Not affiliated with Paylov.** This is an independent project. It is not connected to, affiliated
> with, endorsed by, or sponsored by Paylov or its team. "Paylov" is a trademark of its owner and is
> used here only to name the service this SDK integrates with.

## Features

- Card binding by card number and OTP; saved-card and one-off payments; full refunds.
- Holds with single capture or release, and OFD fiscal receipts.
- Splits of a paid transaction among the merchant and Paylov-issued recipients, with one fiscal
  receipt for the transaction.
- Transaction reconciliation and authenticated webhook decoding.
- Integer tiyin money, typed errors with recovery guidance for ambiguous failures, GET-only retries,
  and metadata-only logging that never records credentials or card data.
- A `@isroilov_an/paylov/testing` entry point with an in-memory gateway for application tests,
  scripted per call or simulating the gateway state Paylov has shown, and a persistent gateway
  simulator server that development environments reach through `baseUrl`.

## Install

```sh
npm install @isroilov_an/paylov
```

Paylov issues the API credentials and, for production, allowlists the networks that may call the
gateway; see [Setup](docs/usage/setup.md).

## Quickstart

```ts
import { PaylovClient, isPaylovApiError } from '@isroilov_an/paylov';

const paylov = new PaylovClient({
  baseUrl: 'https://dev.gw.paylov.uz',
  consumerKey: paylovConsumerKey,
  consumerSecret: paylovConsumerSecret,
  username: paylovUsername,
  password: paylovPassword,
});

try {
  const transaction = await paylov.transactions.get({ transactionId });
  if (transaction.status === 'paid') await orders.markPaid(orderId);
} catch (error) {
  // Unknown to the gateway so far; right after an ambiguous call, read again later.
  if (!isPaylovApiError(error, 'transaction_not_found')) throw error;
  await jobs.reconcileLater(orderId);
} finally {
  await paylov.close();
}
```

`baseUrl` is the bare gateway origin: `https://dev.gw.paylov.uz` for development,
`https://gw2.paylov.uz` for production.

## Documentation

The guides ship in the package under `docs/usage/`. Method contracts are in the JSDoc.

- [Usage index](docs/usage/INDEX.md): the classes, methods and helpers, and the guide that explains
  each; types are in the declarations.
- [Setup](docs/usage/setup.md): requirements, hosts, client lifecycle and a sandbox check.
- [Errors](docs/usage/errors.md): branching on failures and recovery after an ambiguous one.
- [Monitoring](docs/usage/monitoring.md): reporting failures to Sentry without identifiers.
- [Webhooks](docs/usage/webhooks.md): receiving and acknowledging Paylov callbacks.
- [Testing](docs/usage/testing.md): the in-memory gateway, the gateway simulator and webhook
  requests.
- [Examples](https://github.com/IsroilovA/paylov-ts-sdk/tree/main/examples): runnable
  package-consumer and hold-capture flows.

Paylov's own references: the [sandbox](https://sandbox.paylov.uz/) and the
[developer docs](https://developer.paylov.uz/).

## Status

Pre-1.0: any release may contain breaking changes, listed in the [changelog](CHANGELOG.md). Where
Paylov leaves behavior undocumented, the SDK does not guess.

## Contributing

Development happens in the [GitHub repository](https://github.com/IsroilovA/paylov-ts-sdk). Report
vulnerabilities privately as described in the
[security policy](https://github.com/IsroilovA/paylov-ts-sdk/blob/main/SECURITY.md).

## License

[MIT](LICENSE)
