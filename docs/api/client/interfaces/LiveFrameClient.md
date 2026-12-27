# Interface: LiveFrameClient

A multiplexed live-frame connection. All subscriptions share one `EventSource`, which is opened lazily and closed when the last one unsubscribes.

## Properties

### events

> `readonly` **events**: `EventTarget`

Observability target dispatching `CustomEvent`s: `statuschange` (detail: new status), `patch` (detail: the patch), `resync` (detail: the resync payload), `rejected` (detail: the topics over the server limit), `denied` (detail: `{ status }`; the client then closes), `incompatible` (detail: the client and server protocol versions; the client then closes) and `error` (detail: the error).

***

### lastEventId

> `readonly` **lastEventId**: `string` \| `null`

ID of the last event received, used to resume after reconnecting.

***

### status

> `readonly` **status**: [`LiveFrameConnectionStatus`](../type-aliases/LiveFrameConnectionStatus.md)

Current connection state.

## Methods

### close()

> **close**(): `void`

Closes the connection and drops every subscription. The client cannot be reused afterwards.

#### Returns

`void`

***

### subscribe()

> **subscribe**(`subscription`): () => `void`

Adds a subscription and returns a function that removes it.

#### Parameters

##### subscription

[`LiveFrameSubscription`](LiveFrameSubscription.md)

#### Returns

() => `void`
