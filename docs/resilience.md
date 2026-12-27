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

Observe status transitions via `client.events` (`CustomEvent` types: `statuschange`, `patch`, `resync`, `error`).

## Reconnection, backoff, and offline recovery

- **Native retries vs. fatal closes**: when `EventSource` encounters a transient error and stays `CONNECTING`, the browser handles reconnection natively using the `retry:` directive (default `3000` ms). When `EventSource` reaches `CLOSED` (`readyState === 2`), `LiveFrameClient` closes the instance and schedules a new connection.
- **Exponential backoff with jitter**: [`computeReconnectDelay`](./api/shared/functions/computeReconnectDelay.md) computes `min(maxDelayMs, baseDelayMs * factor^attempt)` and spreads it across `[1 - jitterRatio, 1 + jitterRatio]`. Defaults: `baseDelayMs = 1000`, `maxDelayMs = 30000`, `factor = 2`, `jitterRatio = 0.3`.
- **Offline pause**: if `navigator.onLine === false`, reconnection pauses without burning `maxRetries` attempts and resumes immediately when `window` fires `online` (resetting `reconnectAttempt = 0`).
- **Retry cap**: configure `maxRetries` to cap consecutive fatal reconnects. Once `reconnectAttempt >= maxRetries`, the client moves permanently to `closed`. Non-finite values keep retries unbounded.

## Replay with `Last-Event-ID` and resync fallback

1. Every published patch receives a monotonic `<epoch>-<seq>` ID from [`LiveFramePubSub`](./api/server/interfaces/LiveFramePubSub.md).
2. `LiveFrameClient` tracks `lastEventId` monotonically (same-epoch IDs never regress) and passes it as `?lastEventId=` on programmatic reconnects; native `EventSource` retries send the `Last-Event-ID` header.
3. On connect, [`createLiveFrameBroker`](./api/server/functions/createLiveFrameBroker.md) subscribes to live events *first*, calls `pubSub.replaySince(topic, lastEventId)`, buffers any live patches arriving during an async replay, deduplicates by event ID, and sorts multi-topic replays before flushing.
4. If `replaySince()` returns `expired` (`history_expired` or `epoch_mismatch`), the broker emits `live-frame:resync`, prompting subscribed `<FrameHandle>`s to call `frame.reload()` and fetch fresh SSR HTML.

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
