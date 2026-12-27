# Function: createLiveFrameClient()

> **createLiveFrameClient**(`options`): [`LiveFrameClient`](../interfaces/LiveFrameClient.md)

Creates a client for one SSE endpoint. Subscriptions are coalesced in a microtask so that several regions mounted together open a single connection.

## Parameters

### options

[`LiveFrameClientOptions`](../interfaces/LiveFrameClientOptions.md)

## Returns

[`LiveFrameClient`](../interfaces/LiveFrameClient.md)

## Example

```ts
let client = createLiveFrameClient({ endpointUrl: '/_live/frames' })
let stop = client.subscribe({ topic: 'chat', target: 'messages', element })
```
