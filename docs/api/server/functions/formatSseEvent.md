# Function: formatSseEvent()

> **formatSseEvent**(`input`): `string`

Formats an SSE message, terminated by a blank line.

## Parameters

### input

[`SseEventInput`](../interfaces/SseEventInput.md)

## Returns

`string`

## Example

```ts
formatSseEvent({ id: '1-1', event: 'live-frame:patch', data: '{}' })
// 'id: 1-1\nevent: live-frame:patch\ndata: {}\n\n'
```
