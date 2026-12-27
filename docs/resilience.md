# Resilience & Lifecycle

`remix-live-frames` treats network drops, server restarts, and component unmounts as normal events rather than edge cases.

## Client connection state machine

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connecting: subscribe() coalesced in microtask
  connecting --> open: EventSource open (reset attempt = 0)
  open --> reconnecting: EventSource closed (readyState === 2)
  connecting --> reconnecting: EventSource closed (readyState === 2)
  reconnecting --> connecting: backoff timer or browser online event
  reconnecting --> closed: reconnectAttempt >= maxRetries
  open --> idle: last subscription unsubscribes
  connecting --> idle: last subscription unsubscribes
  reconnecting --> idle: last subscription unsubscribes
  idle --> closed: client.close()
  open --> closed: client.close()
  connecting --> closed: client.close() or invalid endpoint URL
```

Observe status transitions via `client.events` (`CustomEvent` types: `statuschange`, `patch`, `resync`, `rejected`, `incompatible`, `error`).

## Reconnection, backoff, and offline recovery

- **Native retries vs. fatal closes**: when `EventSource` encounters a transient error and stays `CONNECTING`, the browser handles reconnection natively using the `retry:` directive (default `3000` ms). When `EventSource` reaches `CLOSED` (`readyState === 2`), `LiveFrameClient` closes the instance and schedules a new connection.
- **Exponential backoff with jitter**: [`computeReconnectDelay`](./api/shared/functions/computeReconnectDelay.md) computes `min(maxDelayMs, baseDelayMs * factor^attempt)` and spreads it across `[1 - jitterRatio, 1 + jitterRatio]`. Defaults: `baseDelayMs = 1000`, `maxDelayMs = 30000`, `factor = 2`, `jitterRatio = 0.3`.
- **Offline pause**: if `navigator.onLine === false`, reconnection pauses without burning `maxRetries` attempts and resumes immediately when `window` fires `online` (resetting `reconnectAttempt = 0`).
- **Silent connections**: a network can die without closing anything. The server says how often it beats, and after two and a half intervals with nothing received the client replaces the connection and resumes. An attempt that does not open within `connectTimeoutMs` (default `30000`) is replaced too. With heartbeats disabled, silence is not detected.
- **Coming back**: a page restored from the back/forward cache, a network that returns and a tab whose timers were frozen all reconnect and resume.
- **Retry cap**: configure `maxRetries` to cap consecutive fatal reconnects. Once `reconnectAttempt >= maxRetries`, the client moves permanently to `closed`. Non-finite values keep retries unbounded.

## Replay with `Last-Event-ID` and resync fallback

1. Every published patch receives a monotonic `<epoch>-<seq>` ID from [`LiveFramePubSub`](./api/server/interfaces/LiveFramePubSub.md).
2. `LiveFrameClient` tracks `lastEventId` monotonically (same-epoch IDs never regress) and passes it as `?lastEventId=` on programmatic reconnects; native `EventSource` retries send the `Last-Event-ID` header.
3. On connect, [`createLiveFrameBroker`](./api/server/functions/createLiveFrameBroker.md) subscribes to live events *first*, calls `pubSub.replaySince(topic, lastEventId)`, buffers any live patches arriving during an async replay, deduplicates by event ID, and sorts multi-topic replays before flushing.
4. If `replaySince()` returns `expired` (`history_expired` or `epoch_mismatch`), or the transport reports lost messages (`transport_gap`), the broker emits `live-frame:resync`, and the client reloads the `<Frame>` around each affected region to fetch fresh HTML.

## Recovery after a resync

Nothing to write: on `live-frame:resync`, every `liveFrame()` region reloads the `<Frame>` it is in. Several regions and topics asking at once cause one reload. After it, the nodes that patches had added are removed, so the route must render the content from your source of truth.

A region outside any `<Frame>` belongs to the top frame, so the whole page is reloaded in place. Put live regions in a `<Frame>` to reload less.

To recover in your own way, pass `onResync`. It replaces the automatic reload:

```tsx
import { liveFrame } from 'remix-live-frames/client'

declare let refetch: () => Promise<void>

export let messages = liveFrame({ topic: 'chat', target: 'messages', onResync: refetch })
```

A manual `client.subscribe()` is reloaded through its `frame` or `recoveryFrame`. With neither and no `onResync`, the client reports an error.

## Where updates can be lost

### Before the first connection

A patch published after the server rendered the page and before the stream opened is not in the page. Take the position of the stream when rendering and hand it to the client:

```ts
import { createLiveFrameBroker } from 'remix-live-frames/server'

let broker = createLiveFrameBroker()

// Server, before reading the data you render.
let cursor = await broker.cursor()
```

```ts
import { createLiveFrameClient } from 'remix-live-frames/client'

// Client, with the cursor received as a prop of your clientEntry.
declare let cursor: string | null
let client = createLiveFrameClient({ endpointUrl: '/_live/frames', initialEventId: cursor })
```

The first connection then receives what was published since. Call `cursor()` **before** reading the data: a change in between arrives twice instead of never, which `replace` absorbs and `append` shows as a repeated item. It applies to the regions that subscribe before the connection opens; a region added later starts from the present. It needs replay: with history disabled, or an adapter without `currentEventId()`, `cursor()` returns `null`.

## Topic limits

A connection serves at most `maxTopics` topics (default `32`), in the order the page subscribed. The others are named in a `rejected` event and reported to `onError`; the rest of the page keeps working. The client also leaves out topics that would make the URL longer than 8000 characters, which many proxies refuse.

## Server limits

| Option | Default | Over the limit |
| --- | --- | --- |
| `maxConnections` (broker) | `10000` streams per instance | `503` with `Retry-After`; the client retries with backoff |
| `maxConnectionsPerKey` (broker) | `32` streams per `connectionKey` | `429` with `Retry-After` |
| `maxPatchBytes` (broker) | 256 KiB | `publish` rejects with `RangeError` |
| `maxHistoryBytes` (`createMemoryPubSub`) | 64 MiB for all topics | the oldest entries go; a client that needed them gets a resync |

`null` removes a broker limit.

## Deploys and bursts

A restart cuts every client at once. Each stream is told its own `retry:`, between the configured value and twice it (`retryJitterRatio`), and after a resync the client waits a random part of `recoveryJitterMs` (default `1000`) before reloading.

Replacements of one region that arrive within 32 ms of each other are applied once, with the latest; `onPatch` runs for those applied. `append` and `prepend` are never skipped, and `client.events` still reports every patch.

## Showing that the page is not live

A disconnected page looks exactly like an up-to-date one. Put `liveStatus()` on an element and style it by the attributes it keeps:

```tsx
import { liveStatus } from 'remix-live-frames/client'
import type { LiveFrameClient } from 'remix-live-frames/client'

declare let client: LiveFrameClient

export let indicator = (
  <p role="status" class="live-status" mix={liveStatus({ client })}>
    Reconnecting. What you see may be out of date.
  </p>
)
```

```css
.live-status[data-live-status='open']:not([data-live-rejected]) {
  display: none;
}
```

`data-live-status` is the client's `status`; `data-live-rejected` counts topics that are not being served. Under a `<LiveFrameProvider>`, `client` can be omitted. The attributes exist only in the browser, so the message shows until the page connects. Delay it with a CSS transition if a brief reconnection should not flash it.

## Watching the server

```ts
import { createLiveFrameBroker } from 'remix-live-frames/server'

let broker = createLiveFrameBroker({
  onEvent(event) {
    if (event.type === 'disconnect') console.log(event.reason, event.durationMs, event.connections)
    if (event.type === 'error') console.error(event.error)
  },
})

// For a metrics gauge:
broker.getConnectionCount()
```

| `type` | When | Extra fields |
| --- | --- | --- |
| `connect` | a stream opens | |
| `disconnect` | a stream ends | `reason` (`closed`, `slow_consumer`, `revoked`, `shutdown`, `error`), `durationMs` |
| `refused` | a connection limit is reached | `scope` (`total`, `key`) |
| `error` | the transport fails while opening a stream | `error` |

Every event has `key` and `topics`, and all but `error` have `connections`. A failed `publish` rejects to its caller and is not an event.

## Slow consumers

A stream whose client leaves more than `maxBufferedBytes` unread (default 1 MiB) gets 5 seconds (`slowConsumerGraceMs`) to read that backlog; until then, what is published to it keeps accumulating, so a burst of publishes does not drop a healthy client. If it does not, the stream is errored, its queue is discarded and its subscriptions are removed. `EventSource` then reconnects and resumes from `Last-Event-ID`, or gets `live-frame:resync` if the history no longer reaches. Replay does not count towards the limit. Set it with `createLiveFrameBroker({ maxBufferedBytes })`, or `null` to remove it.

## Memory bounds in `createMemoryPubSub`

[`createMemoryPubSub`](./api/server/functions/createMemoryPubSub.md) bounds memory without periodic background sweepers:

- Per-channel ring buffer capped at `maxHistoryPerChannel` (default `100`).
- TTL expiration (`historyTtlMs`, default `300000` ms / 5 minutes) swept lazily on `publish()` and `replaySince()`.
- Evicted-topic expiration watermarks capped via an LRU map of `4096` entries; overflow folds into a global watermark so abandoned ephemeral topics cannot grow memory unboundedly while preserving expiration semantics.

## Deterministic cleanup via `AbortSignal`

- **Server**: [`createSseStream`](./api/server/functions/createSseStream.md) attaches cleanup to `request.signal` and `ReadableStream.cancel()`. Both clear the heartbeat timer, detach topic listeners from `LiveFramePubSub`, and run `onStart` cleanup at most once — even when the stream cancels before an async `onStart` resolves. Calling `broker.close()` closes every active stream and clears pending work.
- **Client**: `liveFrame()` removes its subscription on element `remove` and on `handle.signal` abort. `client.close()` cancels pending timers, detaches `online` listeners, closes the active `EventSource`, and suppresses queued microtasks.

## Guarantee → test

| Guarantee | Verified in |
| --- | --- |
| Exponential backoff, jitter bounds, and `NaN`/negative clamping | [`test/shared/backoff.test.ts`](../test/shared/backoff.test.ts) |
| SSE heartbeat intervals, `AbortSignal`, stream `cancel()`, async `onStart` cleanup | [`test/server/sse.test.ts`](../test/server/sse.test.ts) |
| Replay window, TTL sweep, LRU watermark cap (`> 4096` topics), `AbortSignal` zero-leak | [`test/server/pubsub.test.ts`](../test/server/pubsub.test.ts) |
| Async replay buffering, deduplication, multi-topic ordering, `broker.close()` | [`test/server/broker.test.ts`](../test/server/broker.test.ts) |
| Client backoff, `maxRetries`, monotonic `lastEventId`, `resync` reload, teardown | [`test/client/connection.test.ts`](../test/client/connection.test.ts) |
| Real Chromium reconnect replay, `frame.reload()` on resync, unmount cleanup | [`test/e2e/live-frames.test.e2e.ts`](../test/e2e/live-frames.test.e2e.ts) |
