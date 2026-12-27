# Interface: StreamSubscribeOptions

Options for opening an SSE stream from the broker.

## Properties

### heartbeatIntervalMs?

> `readonly` `optional` **heartbeatIntervalMs?**: `number` \| `null`

Overrides the broker default heartbeat.

***

### lastEventId?

> `readonly` `optional` **lastEventId?**: `string` \| `null`

Resume point. Missed patches are replayed, or `live-frame:resync` is sent if replay is impossible.

***

### retryMs?

> `readonly` `optional` **retryMs?**: `number` \| `null`

Overrides the broker default `retry:` hint.

***

### signal?

> `readonly` `optional` **signal?**: `AbortSignal`

Aborting closes the stream and unsubscribes from every topic.

***

### topics

> `readonly` **topics**: readonly `string`[]

Topics to subscribe to. Must contain at least one.
