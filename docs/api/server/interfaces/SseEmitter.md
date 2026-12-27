# Interface: SseEmitter

Handle given to `onStart` for writing to an open SSE stream. All methods are no-ops after the stream closes.

## Properties

### closed

> `readonly` **closed**: `boolean`

Whether the stream has been closed.

## Methods

### close()

> **close**(): `void`

Closes the stream and runs cleanup.

#### Returns

`void`

***

### comment()

> **comment**(`text`): `void`

Writes an SSE comment line (ignored by `EventSource`, useful as a keep-alive).

#### Parameters

##### text

`string`

#### Returns

`void`

***

### event()

> **event**(`input`): `void`

Writes an SSE message.

#### Parameters

##### input

[`SseEventInput`](SseEventInput.md)

#### Returns

`void`

***

### exemptQueued()?

> `optional` **exemptQueued**(): `void`

Stops counting what is already queued towards `maxBufferedBytes`. Call it after a bounded initial burst.

#### Returns

`void`

***

### onClose()?

> `optional` **onClose**(`listener`): `void`

Registers a listener invoked once when the stream closes, with `'slow_consumer'` if that is why.

#### Parameters

##### listener

(`reason?`) => `void`

#### Returns

`void`
