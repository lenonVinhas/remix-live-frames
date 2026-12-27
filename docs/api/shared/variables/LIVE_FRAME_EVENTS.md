# Variable: LIVE\_FRAME\_EVENTS

> `const` **LIVE\_FRAME\_EVENTS**: `object`

SSE event names used on the wire.

## Type Declaration

### cursor

> `readonly` **cursor**: `"live-frame:cursor"` = `'live-frame:cursor'`

Event with no action other than moving the resume point forward.

### heartbeat

> `readonly` **heartbeat**: `"live-frame:heartbeat"` = `'live-frame:heartbeat'`

Sign of life sent while nothing else is.

### hello

> `readonly` **hello**: `"live-frame:hello"` = `'live-frame:hello'`

First event of a stream: protocol version and heartbeat interval.

### patch

> `readonly` **patch**: `"live-frame:patch"` = `'live-frame:patch'`

Event carrying a [LiveFramePatchPayload](../interfaces/LiveFramePatchPayload.md).

### rejected

> `readonly` **rejected**: `"live-frame:rejected"` = `'live-frame:rejected'`

Event carrying a [LiveFrameRejectedPayload](../interfaces/LiveFrameRejectedPayload.md): topics the server is not serving on this stream.

### resync

> `readonly` **resync**: `"live-frame:resync"` = `'live-frame:resync'`

Event asking clients to refresh because replay is impossible.
