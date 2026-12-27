# Interface: LiveFramePubSub

Contract for the transport that fans patches out to subscribers. Implement it to share patches across processes (Redis, Postgres, ...). The default is [createMemoryPubSub](../functions/createMemoryPubSub.md).

## Methods

### close()?

> `optional` **close**(): `void` \| `Promise`\<`void`\>

Optional. Releases resources and detaches every subscriber.

#### Returns

`void` \| `Promise`\<`void`\>

***

### currentEventId()?

> `optional` **currentEventId**(): `string` \| `Promise`\<`string` \| `null`\> \| `null`

Optional. An event ID to resume from: replaying since it returns only what is published after this call.
`null` if this transport cannot replay.

#### Returns

`string` \| `Promise`\<`string` \| `null`\> \| `null`

***

### getSubscriberCount()?

> `optional` **getSubscriberCount**(`topic?`): `number`

Optional. Number of active subscribers for a topic (or in total). Useful for tests and leak checks.

#### Parameters

##### topic?

`string`

#### Returns

`number`

***

### onGap()?

> `optional` **onGap**(`listener`): () => `void`

Optional, and needed by any transport over a network. Call `listener` when messages may not have reached
the subscribers, typically after reconnecting: with a topic, or without one if any topic may be affected.
The broker then tells the clients to refresh. Returns a function that removes the listener.

#### Parameters

##### listener

(`topic?`) => `void`

#### Returns

() => `void`

***

### publish()

> **publish**(`topic`, `patch`): `Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

Stores and broadcasts a patch, returning it with its assigned event ID.

#### Parameters

##### topic

`string`

##### patch

[`LiveFramePatchPayload`](../../shared/interfaces/LiveFramePatchPayload.md)

#### Returns

`Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

***

### replaySince()?

> `optional` **replaySince**(`topic`, `lastEventId`): `Promise`\<[`ReplayResult`](../type-aliases/ReplayResult.md)\>

Optional. Returns the patches published after `lastEventId`, or `expired` if that is no longer possible.

#### Parameters

##### topic

`string`

##### lastEventId

`string`

#### Returns

`Promise`\<[`ReplayResult`](../type-aliases/ReplayResult.md)\>

***

### subscribe()

> **subscribe**(`topic`, `listener`, `signal?`): () => `void`

Subscribes to a topic. Returns an unsubscribe function. If `signal` is given, aborting it must unsubscribe automatically.

#### Parameters

##### topic

`string`

##### listener

(`patch`) => `void`

##### signal?

`AbortSignal`

#### Returns

() => `void`
