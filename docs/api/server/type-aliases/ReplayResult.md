# Type Alias: ReplayResult

> **ReplayResult** = \{ `patches`: readonly [`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)[]; `status`: `"ok"`; \} \| \{ `lastEventId?`: `string`; `reason?`: `"history_expired"` \| `"epoch_mismatch"`; `status`: `"expired"`; \}

Result of [LiveFramePubSub.replaySince](../interfaces/LiveFramePubSub.md#replaysince): the missed patches (`ok`) or a signal that replay is impossible (`expired`), which makes the broker send `live-frame:resync`.

## Union Members

### Type Literal

\{ `patches`: readonly [`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)[]; `status`: `"ok"`; \}

#### patches

> `readonly` **patches**: readonly [`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)[]

Patches published after the requested ID, in order.

#### status

> `readonly` **status**: `"ok"`

Replay succeeded.

***

### Type Literal

\{ `lastEventId?`: `string`; `reason?`: `"history_expired"` \| `"epoch_mismatch"`; `status`: `"expired"`; \}

#### lastEventId?

> `readonly` `optional` **lastEventId?**: `string`

Latest event ID. Lets the client resume from here after resynchronizing, instead of resyncing again.

#### reason?

> `readonly` `optional` **reason?**: `"history_expired"` \| `"epoch_mismatch"`

Why replay is not possible.

#### status

> `readonly` **status**: `"expired"`

Replay is not possible; the client must resynchronize.
