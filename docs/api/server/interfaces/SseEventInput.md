# Interface: SseEventInput

Fields of a single SSE message.

## Properties

### data

> `readonly` **data**: `string`

Message body. Multi-line values are split into several `data:` lines.

***

### event?

> `readonly` `optional` **event?**: `string`

Event name (`event:`). Line breaks are stripped.

***

### id?

> `readonly` `optional` **id?**: `string`

Event ID (`id:`). Line breaks are stripped.

***

### retry?

> `readonly` `optional` **retry?**: `number`

Reconnection delay hint in milliseconds (`retry:`). Ignored if negative or non-finite.
