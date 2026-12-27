# Interface: LiveFrameRejectedPayload

Payload of `live-frame:rejected`.

## Properties

### limit

> `readonly` **limit**: `number`

Most topics one connection may have, or most characters of its URL.

***

### reason

> `readonly` **reason**: `"too_many_topics"` \| `"url_too_long"`

Why: over the server's `maxTopics`, or left out by the client because the URL would be too long.

***

### topics

> `readonly` **topics**: readonly `string`[]

Topics that were asked for and are not being served.
