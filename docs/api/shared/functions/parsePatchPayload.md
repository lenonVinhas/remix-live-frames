# Function: parsePatchPayload()

> **parsePatchPayload**(`raw`, `id`): [`LiveFramePatch`](../interfaces/LiveFramePatch.md) \| `null`

Parses and validates the `data:` of a `live-frame:patch` event.

## Parameters

### raw

`string`

The JSON string.

### id

`string`

The event ID from the SSE `id:` field.

## Returns

[`LiveFramePatch`](../interfaces/LiveFramePatch.md) \| `null`

The patch, or `null` when the payload is malformed or invalid.
