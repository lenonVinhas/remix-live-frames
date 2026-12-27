# Custom PubSub Adapters

[`createMemoryPubSub`](./api/server/functions/createMemoryPubSub.md) keeps subscriptions and replay history inside a single process. When running multiple application instances behind a load balancer, implement [`LiveFramePubSub`](./api/server/interfaces/LiveFramePubSub.md) on top of Redis, Postgres `LISTEN/NOTIFY`, NATS, or another shared broker.

## Contract requirements

| Method | Required | Responsibility |
| --- | --- | --- |
| `publish(topic, payload)` | Yes | Assign a monotonic `<epoch>-<seq>` `id`, store optional replay history, broadcast to active subscribers, and return the `LiveFramePatch` |
| `subscribe(topic, listener, signal?)` | Yes | Register `listener` for `topic`, detach on returned unsubscribe function, and detach automatically if `signal` aborts |
| `replaySince(topic, lastEventId)` | Optional | Return `{ status: 'ok', patches }` in chronological order, or `{ status: 'expired', reason }` to trigger `live-frame:resync`. Without it, every reconnection makes the page refresh |
| `currentEventId()` | Optional | Return an ID that replaying from yields only later patches, so `broker.cursor()` can cover the gap before the first connection and every new connection gets a resume point. Take a new sequence number for it, or return `null` |
| `onGap(listener)` | Needed over a network | Call `listener(topic?)` when messages may not have arrived; returns a function that removes it. See below |
| `getSubscriberCount(topic?)` | Optional | Report active subscribers for monitoring and leak tests |
| `close()` | Optional | Release external connections and detach remaining listeners when `broker.close()` runs |

The broker keeps the topic `live-frame:control` to tell instances to disconnect a user. An adapter carries it like any other; do not filter it out.

## Lost messages

Open streams do not reconnect when your transport does, so whatever the transport dropped stays missing on screen and nobody notices. Call the `onGap` listeners once the subscription is restored: with a topic if you know which one was affected, without one otherwise. The broker sends every affected stream `live-frame:resync` with reason `transport_gap`, and the page refreshes those regions.

Your transport client must reconnect and subscribe again on its own, and fail pending commands instead of keeping them forever. Report the gap after the subscription is back, not when it drops, or the refresh may still miss messages.

Catch what a listener throws: delivery usually runs in a socket callback, where an exception can end the process.

## Testing your adapter

`remix-live-frames/testing` has the checks every adapter must pass. It depends on no test runner:

```ts
import { createMemoryPubSub } from 'remix-live-frames/server'
import { pubSubContract } from 'remix-live-frames/testing'
import { describe, it } from 'remix/test'

describe('my adapter', () => {
  // A fresh transport for each check.
  let create = () => ({ pubSub: createMemoryPubSub() })
  for (let { name, run } of pubSubContract(create)) it(name, run)
})
```

Besides `pubSub`, the factory can return `peer` (a second instance on the same transport, to check delivery across servers), `interrupt` (break the connection, to check `onGap` and recovery) and `close`. Pass `historyPerTopic` if your history is bounded by count. A check for an optional method your adapter lacks passes without testing anything.

## Event ID format (`<epoch>-<seq>`)

Always format `patch.id` as `${epoch}-${seq}` where `seq` is a monotonically increasing non-negative integer (`0`, `1`, `2`, ...) and `epoch` identifies the current stream/history instance (never contains `-` ambiguity if avoided, parsed via `lastIndexOf('-')` by [`parseEventId`](./api/shared/functions/parseEventId.md)).

When a client reconnects with a `lastEventId` from a different `epoch`, return `{ status: 'expired', reason: 'epoch_mismatch' }`. When the ID is older than your retained window, return `{ status: 'expired', reason: 'history_expired' }`.

### The sequence is shared by all topics

`seq` must increase across **every topic** in the same `epoch`, not per topic. The client multiplexes topics over one connection and sends back a single `lastEventId`, the highest it has seen. With one counter per topic, a client that saw `chat` at 10 and `alerts` at 2 reconnects with `10`, and missed `alerts` events 3 to 10 are never replayed. On Redis, use one `INCR` key for the whole stream; on Postgres, one sequence.

A shared counter leaves gaps inside each topic. Do not treat a gap as expired history: keep track of the highest `seq` you evicted from each topic, and return `history_expired` only when `lastEventId` is older than it.

Return the point to resume from as `lastEventId` in every `expired` result. Take a new sequence number for it, so that it is newer than anything evicted. Without it, the client gets the same resync on each reconnect until a new event arrives.

## Replay + live subscription ordering

[`createLiveFrameBroker`](./api/server/functions/createLiveFrameBroker.md) subscribes to live updates **before** calling `replaySince()`, buffers incoming patches while `replaySince()` awaits I/O, and deduplicates by `patch.id`, also when the live delivery of a replayed patch arrives after the replay. Your adapter does not need to lock publishers during replay. It does need to assign `id` before fanning out, to fan out in `id` order, and to have `subscribe()` in effect when it returns: with a network transport, subscribe once when the adapter is created and dispatch to listeners in memory.

## Runnable reference implementation

See [`examples/custom-pubsub/pubsub.ts`](../examples/custom-pubsub/pubsub.ts) and its contract test [`examples/custom-pubsub/custom-pubsub.test.ts`](../examples/custom-pubsub/custom-pubsub.test.ts) for a complete cross-broker adapter built on Web Standards.

[`examples/redis-pubsub/pubsub.ts`](../examples/redis-pubsub/pubsub.ts) shares topics between instances through Redis. It publishes with a Lua script, so that IDs, history and delivery order agree across instances. History is bounded by count, not by age. A lost connection or a restart of Redis makes open pages refresh. [`test/server/redis-pubsub.test.ts`](../test/server/redis-pubsub.test.ts) runs it against a real `redis-server`, and is skipped where there is none.

## Runtimes

Checked by `npm run runtimes:check` on Node 24.24, Bun 1.4.3, Deno 1.44 and Cloudflare Workers (`wrangler` 4.177, locally).

| Runtime | Notes |
| --- | --- |
| Node.js | No configuration. |
| Bun | `Bun.serve` closes a connection after 10 seconds of silence. Keep the heartbeat below that; the default (`8000` ms) is. |
| Deno | No configuration. |
| Cloudflare Workers | The broker can be created at module scope. Each isolate has its own memory, so with `createMemoryPubSub` a publish only reaches clients connected to the same isolate. Route publishes and streams to one Durable Object, or use an external transport. |
