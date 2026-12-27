# Function: parseResyncPayload()

> **parseResyncPayload**(`raw`): [`LiveFrameResyncPayload`](../interfaces/LiveFrameResyncPayload.md) \| `null`

Parses and validates the `data:` of a `live-frame:resync` event.

## Parameters

### raw

`string`

## Returns

[`LiveFrameResyncPayload`](../interfaces/LiveFrameResyncPayload.md) \| `null`

The payload, or `null` when it is malformed.
