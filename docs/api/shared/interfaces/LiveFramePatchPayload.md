# Interface: LiveFramePatchPayload

Wire payload of a `live-frame:patch` event (the JSON in the SSE `data:` field).

## Extended by

- [`LiveFramePatch`](LiveFramePatch.md)

## Properties

### html

> `readonly` **html**: `string`

HTML fragment. Treated as untrusted by the client sanitizer unless `trustScripts` is set or `rendered` applies.

***

### mode

> `readonly` **mode**: [`LiveFrameMode`](../type-aliases/LiveFrameMode.md)

How the HTML is applied.

***

### rendered?

> `readonly` `optional` **rendered?**: `boolean`

Set by `publishRendered`: output of the server's own renderer, applied to a `<Frame>` as it is, components included.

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
