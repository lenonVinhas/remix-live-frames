# Interface: ParsedEventId

A parsed `<epoch>-<seq>` event ID.

## Properties

### epoch

> `readonly` **epoch**: `string`

Broker instance identifier. Changes when the broker restarts.

***

### seq

> `readonly` **seq**: `number`

Monotonic sequence number within the epoch.
