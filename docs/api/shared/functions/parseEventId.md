# Function: parseEventId()

> **parseEventId**(`eventId`): [`ParsedEventId`](../interfaces/ParsedEventId.md) \| `null`

Parses an event ID of the form `<epoch>-<seq>`.

## Parameters

### eventId

`string`

The raw ID. Surrounding whitespace is ignored.

## Returns

[`ParsedEventId`](../interfaces/ParsedEventId.md) \| `null`

The parsed ID, or `null` when it is malformed.
