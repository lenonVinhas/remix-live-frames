# Function: liveFramesMiddleware()

> **liveFramesMiddleware**(`broker`): `Middleware`\<\{ `key`: \{ `defaultValue?`: [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md); \}; `property`: `"liveFrames"`; `value`: [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md); \}\>

Router middleware that exposes the broker as `context.liveFrames`.

## Parameters

### broker

[`LiveFrameBroker`](../interfaces/LiveFrameBroker.md)

The broker to expose.

## Returns

`Middleware`\<\{ `key`: \{ `defaultValue?`: [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md); \}; `property`: `"liveFrames"`; `value`: [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md); \}\>
