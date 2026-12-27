# Interface: CreateSseStreamOptions

Options for [createSseStream](../functions/createSseStream.md).

## Properties

### heartbeatEvent?

> `readonly` `optional` **heartbeatEvent?**: `string`

Sends each heartbeat as an event of this name, which page code can see, instead of as a comment.

***

### heartbeatIntervalMs?

> `readonly` `optional` **heartbeatIntervalMs?**: `number` \| `null`

Interval between `: heartbeat <timestamp>` comments. `null`, `undefined` or `0` disables heartbeats.

***

### maxBufferedBytes?

> `readonly` `optional` **maxBufferedBytes?**: `number` \| `null`

Bytes a consumer may leave unread before the stream is errored and cleaned up. Default `1048576`; `null` removes the limit.

***

### now?

> `readonly` `optional` **now?**: () => `number`

Clock used for heartbeat timestamps. Default `Date.now`.

#### Returns

`number`

***

### onStart?

> `readonly` `optional` **onStart?**: (`emit`) => `void` \| `Promise`\<`void` \| (() => `void`)\> \| (() => `void`)

Called once when the stream opens. May return a cleanup function (or a promise of one) that runs exactly once when the stream closes.

#### Parameters

##### emit

[`SseEmitter`](SseEmitter.md)

#### Returns

`void` \| `Promise`\<`void` \| (() => `void`)\> \| (() => `void`)

***

### retryMs?

> `readonly` `optional` **retryMs?**: `number` \| `null`

Initial `retry:` directive in milliseconds. `null` or `undefined` omits it.

***

### signal?

> `readonly` `optional` **signal?**: `AbortSignal`

Aborting this signal closes the stream and runs cleanup. Pass `request.signal`.

***

### slowConsumerGraceMs?

> `readonly` `optional` **slowConsumerGraceMs?**: `number`

Time a consumer that is over `maxBufferedBytes` has to read what was queued then, so that a burst does not count as slowness. Default `5000`.
