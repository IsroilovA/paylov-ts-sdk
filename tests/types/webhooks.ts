/** Compile-time contracts for inbound webhooks. */

import type { IncomingMessage } from 'node:http';

import { PaylovWebhookReceiver, type WebhookOutcome } from '../../src/index.js';
import { consume } from './exact.js';

const receiver = new PaylovWebhookReceiver({
  credentials: [
    {
      login: 'EXAMPLE-CALLBACK-LOGIN',
      password: 'EXAMPLE-CALLBACK-PASSWORD-NOT-A-REAL-CREDENTIAL',
    },
  ],
});
// @ts-expect-error at least one credential pair
consume(new PaylovWebhookReceiver({ credentials: [] }));
// @ts-expect-error a single pair goes in the credentials list
consume(new PaylovWebhookReceiver({ login: 'EXAMPLE-CALLBACK-LOGIN', password: 'x' }));
const outcome: WebhookOutcome = receiver.receive({ method: 'POST', headers: {}, body: {} });
if (outcome.kind !== 'invalid') {
  const credentialIndex: number = outcome.credentialIndex;
  consume(credentialIndex);
}

declare const nodeRequest: IncomingMessage;
void receiver.receive({
  method: nodeRequest.method,
  headers: nodeRequest.headersDistinct,
  body: '',
});
declare const fetchRequest: Request;
void receiver.receive({ method: fetchRequest.method, headers: fetchRequest.headers, body: '' });
// @ts-expect-error the body is required, even when empty
void receiver.receive({ method: 'POST', headers: {} });
void receiver.receive({ method: 'POST', headers: {}, body: new Uint8Array() });
void receiver.receive({ method: 'POST', headers: {}, body: new ArrayBuffer(0) });
void receiver.receive({ method: 'POST', headers: {}, body: { jsonrpc: '2.0', params: [1, null] } });
// @ts-expect-error an unread Fetch body stream cannot be decoded
void receiver.receive({ method: 'POST', headers: {}, body: fetchRequest.body });
// @ts-expect-error read a Blob first
void receiver.receive({ method: 'POST', headers: {}, body: new Blob([]) });

switch (outcome.kind) {
  case 'transaction.cancel': {
    const cancelledAt: Date = outcome.cancelledAt;
    consume(outcome.transactionId, outcome.amountTiyin, cancelledAt);
    // @ts-expect-error notifications carry no JSON-RPC id
    consume(outcome.id);
    break;
  }
  case 'invalid':
    consume(outcome.reason);
    break;
  default: {
    const exhaustive: never = outcome;
    consume(exhaustive);
  }
}
