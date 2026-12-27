# Type Alias: LiveFrameBrokerEvent

> **LiveFrameBrokerEvent** = `object` & (\{ `connections`: `number`; `type`: `"connect"`; \} \| \{ `connections`: `number`; `durationMs`: `number`; `reason`: [`LiveFrameDisconnectReason`](LiveFrameDisconnectReason.md); `type`: `"disconnect"`; \} \| \{ `connections`: `number`; `scope`: `"total"` \| `"key"`; `type`: `"refused"`; \} \| \{ `error`: `unknown`; `type`: `"error"`; \})

What [LiveFrameBrokerOptions.onEvent](../interfaces/LiveFrameBrokerOptions.md#onevent) receives. `connections` counts the streams open on this instance afterwards.

## Type Declaration

### key

> `readonly` **key**: `string` \| `undefined`

The stream's `key`, if it has one.

### topics

> `readonly` **topics**: readonly `string`[]

The stream's topics.
