# Type Alias: ReplayResult

> **ReplayResult** = \{ `patches`: readonly [`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)[]; `status`: `"ok"`; \} \| \{ `reason?`: `"history_expired"` \| `"epoch_mismatch"`; `status`: `"expired"`; \}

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

\{ `reason?`: `"history_expired"` \| `"epoch_mismatch"`; `status`: `"expired"`; \}

#### reason?

> `readonly` `optional` **reason?**: `"history_expired"` \| `"epoch_mismatch"`

Why replay is not possible.

#### status

> `readonly` **status**: `"expired"`

Replay is not possible; the client must resynchronize.
