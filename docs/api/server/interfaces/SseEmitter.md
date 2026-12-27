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

### onClose()?

> `optional` **onClose**(`listener`): `void`

Registers a listener invoked once when the stream closes.

#### Parameters

##### listener

() => `void`

#### Returns

`void`
