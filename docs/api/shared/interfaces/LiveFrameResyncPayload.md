# Interface: LiveFrameResyncPayload

Wire payload of a `live-frame:resync` event.

## Properties

### reason

> `readonly` **reason**: [`LiveFrameResyncReason`](../type-aliases/LiveFrameResyncReason.md)

Why replay was not possible.

***

### topic

> `readonly` **topic**: `string`

Topic that needs a full refresh (`*` means every topic).
