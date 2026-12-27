# Function: createMemoryPubSub()

> **createMemoryPubSub**(`options?`): [`LiveFramePubSub`](../interfaces/LiveFramePubSub.md)

Creates an in-process [LiveFramePubSub](../interfaces/LiveFramePubSub.md) with a bounded, TTL-limited replay history and leak-free subscriptions.

It does not share state across processes; use a custom adapter for multi-instance deployments.

## Parameters

### options?

[`MemoryPubSubOptions`](../interfaces/MemoryPubSubOptions.md)

## Returns

[`LiveFramePubSub`](../interfaces/LiveFramePubSub.md)
