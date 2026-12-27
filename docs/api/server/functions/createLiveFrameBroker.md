# Function: createLiveFrameBroker()

> **createLiveFrameBroker**(`options?`): [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md)

Creates a broker. There is no global instance: create one per application and pass it to [liveFramesMiddleware](liveFramesMiddleware.md).

## Parameters

### options?

[`LiveFrameBrokerOptions`](../interfaces/LiveFrameBrokerOptions.md)

## Returns

[`LiveFrameBroker`](../interfaces/LiveFrameBroker.md)

## Example

```ts
let broker = createLiveFrameBroker({ defaultHeartbeatMs: 20_000 })
```
