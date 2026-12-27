# Interface: StreamSubscribeOptions

Options for opening an SSE stream from the broker.

## Properties

### heartbeatIntervalMs?

> `readonly` `optional` **heartbeatIntervalMs?**: `number` \| `null`

Overrides the broker default heartbeat.

***

### key?

> `readonly` `optional` **key?**: `string`

Who the stream belongs to, usually a user ID. Used by `maxConnectionsPerKey` and [LiveFrameBroker.disconnect](LiveFrameBroker.md#disconnect).

***

### lastEventId?

> `readonly` `optional` **lastEventId?**: `string` \| `null`

Resume point. Missed patches are replayed, or `live-frame:resync` is sent if replay is impossible.

***

### rejected?

> `readonly` `optional` **rejected?**: [`LiveFrameRejectedPayload`](../../shared/interfaces/LiveFrameRejectedPayload.md)

Topics asked for that this stream does not serve, told to the client.

***

### retryMs?

> `readonly` `optional` **retryMs?**: `number` \| `null`

Overrides the broker default `retry:` hint.

***

### signal?

> `readonly` `optional` **signal?**: `AbortSignal`

Aborting closes the stream and unsubscribes from every topic.

***

### skipReplayTopics?

> `readonly` `optional` **skipReplayTopics?**: readonly `string`[]

Topics in `topics` that the client has just subscribed to: they get no replay, only live patches.

***

### topics

> `readonly` **topics**: readonly `string`[]

Topics to subscribe to. Must contain at least one.
