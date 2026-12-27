# Interface: LiveFramePatchPayload

Wire payload of a `live-frame:patch` event (the JSON in the SSE `data:` field).

## Extended by

- [`LiveFramePatch`](LiveFramePatch.md)

## Properties

### html

> `readonly` **html**: `string`

HTML fragment. Always treated as untrusted by the client sanitizer unless `trustScripts` is set.

***

### mode

> `readonly` **mode**: [`LiveFrameMode`](../type-aliases/LiveFrameMode.md)

How the HTML is applied.

***

### target

> `readonly` **target**: `string`

Logical target inside the topic: a `<Frame name>` or the `target` of a `liveFrame()` mixin.

***

### timestamp

> `readonly` **timestamp**: `number`

Publication time in epoch milliseconds.

***

### topic

> `readonly` **topic**: `string`

Channel the patch was published to (1-128 characters, no control characters).
