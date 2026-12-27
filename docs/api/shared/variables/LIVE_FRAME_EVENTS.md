# Variable: LIVE\_FRAME\_EVENTS

> `const` **LIVE\_FRAME\_EVENTS**: `object`

SSE event names used on the wire.

## Type Declaration

### patch

> `readonly` **patch**: `"live-frame:patch"` = `'live-frame:patch'`

Event carrying a [LiveFramePatchPayload](../interfaces/LiveFramePatchPayload.md).

### resync

> `readonly` **resync**: `"live-frame:resync"` = `'live-frame:resync'`

Event asking clients to refresh because replay is impossible.
