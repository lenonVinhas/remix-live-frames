# Interface: MemoryPubSubOptions

Options for [createMemoryPubSub](../functions/createMemoryPubSub.md).

## Properties

### epoch?

> `readonly` `optional` **epoch?**: `string`

Epoch used in event IDs. Default: random per instance.

***

### historyTtlMs?

> `readonly` `optional` **historyTtlMs?**: `number`

How long a patch stays replayable. Default `300000` (5 minutes).

***

### maxHistoryBytes?

> `readonly` `optional` **maxHistoryBytes?**: `number`

Memory for the replay history of all topics together, estimated at two bytes per character. The oldest entries go first. Default `67108864` (64 MiB).

***

### maxHistoryPerChannel?

> `readonly` `optional` **maxHistoryPerChannel?**: `number`

Ring-buffer size per topic used for replay. `0` disables history. Default `100`.

***

### now?

> `readonly` `optional` **now?**: () => `number`

Clock in milliseconds. Default `Date.now`.

#### Returns

`number`
