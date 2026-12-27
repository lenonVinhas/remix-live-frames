# Interface: LiveFramePatch

A published patch: the wire payload plus its event ID.

## Extends

- [`LiveFramePatchPayload`](LiveFramePatchPayload.md)

## Properties

### html

> `readonly` **html**: `string`

HTML fragment. Treated as untrusted by the client sanitizer unless `trustScripts` is set or `rendered` applies.

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`html`](LiveFramePatchPayload.md#html)

***

### id

> `readonly` **id**: `string`

Event ID in `<epoch>-<seq>` form. Used as the SSE `id:` and for `Last-Event-ID` replay.

***

### mode

> `readonly` **mode**: [`LiveFrameMode`](../type-aliases/LiveFrameMode.md)

How the HTML is applied.

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`mode`](LiveFramePatchPayload.md#mode)

***

### rendered?

> `readonly` `optional` **rendered?**: `boolean`

Set by `publishRendered`: output of the server's own renderer, applied to a `<Frame>` as it is, components included.

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`rendered`](LiveFramePatchPayload.md#rendered)

***

### target

> `readonly` **target**: `string`

Logical target inside the topic: a `<Frame name>` or the `target` of a `liveFrame()` mixin.

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`target`](LiveFramePatchPayload.md#target)

***

### timestamp

> `readonly` **timestamp**: `number`

Publication time in epoch milliseconds.

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`timestamp`](LiveFramePatchPayload.md#timestamp)

***

### topic

> `readonly` **topic**: `string`

Channel the patch was published to (1-128 characters, no control characters).

#### Inherited from

[`LiveFramePatchPayload`](LiveFramePatchPayload.md).[`topic`](LiveFramePatchPayload.md#topic)
