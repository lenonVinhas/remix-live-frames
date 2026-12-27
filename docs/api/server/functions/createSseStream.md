# Function: createSseStream()

> **createSseStream**(`options?`): `ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\>

Creates a `ReadableStream` of SSE bytes with heartbeat and deterministic cleanup.

The stream closes, clears its heartbeat timer and runs the cleanup returned by `onStart` when the consumer cancels it or `signal` aborts.

## Parameters

### options?

[`CreateSseStreamOptions`](../interfaces/CreateSseStreamOptions.md) = `{}`

See [CreateSseStreamOptions](../interfaces/CreateSseStreamOptions.md).

## Returns

`ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\>
