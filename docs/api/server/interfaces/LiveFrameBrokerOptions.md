# Interface: LiveFrameBrokerOptions

Options for [createLiveFrameBroker](../functions/createLiveFrameBroker.md).

## Properties

### defaultHeartbeatMs?

> `readonly` `optional` **defaultHeartbeatMs?**: `number` \| `null`

Heartbeat interval for streams that do not set one. Default `8000`; `null` or `0` disables it.

***

### defaultRetryMs?

> `readonly` `optional` **defaultRetryMs?**: `number` \| `null`

`retry:` hint for streams that do not set one. Default `3000`; `null` omits it.

***

### maxBufferedBytes?

> `readonly` `optional` **maxBufferedBytes?**: `number` \| `null`

Bytes each stream may leave unread, not counting replay, before it is dropped. Default `1048576`; `null` removes the limit.

***

### maxConnections?

> `readonly` `optional` **maxConnections?**: `number` \| `null`

Most streams this instance holds at once. Default `10000`; `null` removes the limit.

***

### maxConnectionsPerKey?

> `readonly` `optional` **maxConnectionsPerKey?**: `number` \| `null`

Most streams of one `key` (a user, usually) on this instance. Default `32`; `null` removes the limit.

***

### maxPatchBytes?

> `readonly` `optional` **maxPatchBytes?**: `number` \| `null`

Largest HTML of one patch, in bytes of UTF-8. Default `262144`; `null` removes the limit.

***

### now?

> `readonly` `optional` **now?**: () => `number`

Clock in milliseconds. Default `Date.now`.

#### Returns

`number`

***

### onEvent?

> `readonly` `optional` **onEvent?**: (`event`) => `void`

Called as streams come and go, are refused or fail. For logs and metrics; what it throws is ignored.

#### Parameters

##### event

[`LiveFrameBrokerEvent`](../type-aliases/LiveFrameBrokerEvent.md)

#### Returns

`void`

***

### pubSub?

> `readonly` `optional` **pubSub?**: [`LiveFramePubSub`](LiveFramePubSub.md)

Transport used to publish and subscribe. Default: a new in-memory instance.

***

### random?

> `readonly` `optional` **random?**: () => `number`

Random source in `[0, 1]` for the `retry:` hint. Default `Math.random`.

#### Returns

`number`

***

### retryJitterRatio?

> `readonly` `optional` **retryJitterRatio?**: `number`

Each stream's `retry:` hint is drawn between the value and `1 + retryJitterRatio` times it, so that clients cut at once do not return at once. Default `1`; `0` disables it.

***

### slowConsumerGraceMs?

> `readonly` `optional` **slowConsumerGraceMs?**: `number`

Time a stream over `maxBufferedBytes` has to read that backlog before it is dropped. Default `5000`.
