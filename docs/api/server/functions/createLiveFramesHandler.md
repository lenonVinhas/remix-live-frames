# Function: createLiveFramesHandler()

> **createLiveFramesHandler**(`explicitBroker?`, `options?`): `RequestHandler`\<`any`\>

Creates the request handler that serves the SSE endpoint.

It validates topics (`400` on missing or invalid), leaves out those over `maxTopics`, runs `authorize`, reads `Last-Event-ID` (header first, then the `lastEventId` query parameter) and returns the stream.

## Parameters

### explicitBroker?

[`LiveFrameBroker`](../interfaces/LiveFrameBroker.md)

Broker to use. If omitted, the one installed by [liveFramesMiddleware](liveFramesMiddleware.md) is used.

### options?

[`LiveFramesHandlerOptions`](../interfaces/LiveFramesHandlerOptions.md)

See [LiveFramesHandlerOptions](../interfaces/LiveFramesHandlerOptions.md).

## Returns

`RequestHandler`\<`any`\>
