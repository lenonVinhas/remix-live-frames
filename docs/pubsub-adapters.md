# Custom PubSub Adapters

[`createMemoryPubSub`](./api/server/functions/createMemoryPubSub.md) keeps subscriptions and replay history inside a single Node process. When running multiple application instances behind a load balancer, implement [`LiveFramePubSub`](./api/server/interfaces/LiveFramePubSub.md) on top of Redis, Postgres `LISTEN/NOTIFY`, NATS, or another shared broker.

## Contract requirements

| Method | Required | Responsibility |
| --- | --- | --- |
| `publish(topic, payload)` | Yes | Assign a monotonic `<epoch>-<seq>` `id`, store optional replay history, broadcast to active subscribers, and return the `LiveFramePatch` |
| `subscribe(topic, listener, signal?)` | Yes | Register `listener` for `topic`, detach on returned unsubscribe function, and detach automatically if `signal` aborts |
| `replaySince(topic, lastEventId)` | Optional | Return `{ status: 'ok', patches }` in chronological order, or `{ status: 'expired', reason }` to trigger `live-frame:resync` |
| `getSubscriberCount(topic?)` | Optional | Report active subscribers for monitoring and leak tests |
| `close()` | Optional | Release external connections and detach remaining listeners when `broker.close()` runs |

## Event ID format (`<epoch>-<seq>`)

Always format `patch.id` as `${epoch}-${seq}` where `seq` is a monotonically increasing non-negative integer (`0`, `1`, `2`, ...) and `epoch` identifies the current stream/history instance (never contains `-` ambiguity if avoided, parsed via `lastIndexOf('-')` by [`parseEventId`](./api/shared/functions/parseEventId.md)).

When a client reconnects with a `lastEventId` from a different `epoch`, return `{ status: 'expired', reason: 'epoch_mismatch' }`. When the ID is older than your retained window, return `{ status: 'expired', reason: 'history_expired' }`.

## Replay + live subscription ordering

[`createLiveFrameBroker`](./api/server/functions/createLiveFrameBroker.md) subscribes to live updates **before** calling `replaySince()`, buffers incoming patches while `replaySince()` awaits I/O, and deduplicates by `patch.id`. Your adapter does not need to lock publishers during replay — just ensure `publish()` assigns `id` before fanning out.

## Runnable reference implementation

See [`examples/custom-pubsub/pubsub.ts`](../examples/custom-pubsub/pubsub.ts) and its contract test [`examples/custom-pubsub/custom-pubsub.test.ts`](../examples/custom-pubsub/custom-pubsub.test.ts) for a complete cross-broker adapter built on Web Standards.
