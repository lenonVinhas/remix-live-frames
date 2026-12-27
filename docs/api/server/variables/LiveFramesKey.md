# Variable: LiveFramesKey

> `const` **LiveFramesKey**: `object`

Context key under which [liveFramesMiddleware](../functions/liveFramesMiddleware.md) stores the broker. Read it with `context.get(LiveFramesKey)` or `context.liveFrames`.

## Type Declaration

### defaultValue?

> `optional` **defaultValue?**: [`LiveFrameBroker`](../interfaces/LiveFrameBroker.md)

Value returned when no broker has been installed on the context.
