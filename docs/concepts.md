# Concepts

`remix-live-frames` connects server-side events to specific regions in Remix 3 pages over Server-Sent Events (SSE). Instead of reloading the whole document or polling endpoints on a timer, the server pushes small HTML fragments addressed to named targets.

## Architecture overview

```mermaid
flowchart LR
  Action[Route action / job] -->|publishHtml| Broker[LiveFrameBroker]
  Broker -->|publish / subscribe| PubSub[LiveFramePubSub]
  PubSub --> Broker
  Broker -->|SSE stream| Handler[createLiveFramesHandler]
  Handler -->|HTTP text/event-stream| ES[Browser EventSource]
  ES --> Client[LiveFrameClient]
  Client -->|replace| Frame[Remix FrameHandle]
  Client -->|replace / append / prepend| El[Host Element via liveFrame]
```

No global singleton exists. You create a broker with [`createLiveFrameBroker`](./api/server/functions/createLiveFrameBroker.md), expose it through [`liveFramesMiddleware`](./api/server/functions/liveFramesMiddleware.md), and instantiate a client on the browser side with [`createLiveFrameClient`](./api/client/functions/createLiveFrameClient.md).

## Topics, targets, and modes

Every published patch carries three routing fields:

| Field | Role | Constraints |
| --- | --- | --- |
| `topic` | Broadcast channel subscribed by clients (`chat`, `room:42`) | 1–128 chars after trim; no `\r`, `\n`, `\0` |
| `target` | Region inside the page (`messages`, `counter`) | 1–128 chars after trim; no `\r`, `\n`, `\0` |
| `mode` | DOM update strategy: `replace`, `append`, or `prepend` | Default `replace` |

A single SSE connection can subscribe to multiple topics (`?topic=alpha&topic=beta`), and each topic can address any number of distinct targets on the page.

## Remix `<Frame>` vs. host element

In Remix 3, `<Frame>` renders between HTML comment markers (`<!-- rmx:f:... -->`) rather than owning a wrapper DOM element. Its runtime handle (`FrameHandle`) exposes `replace(html)` and `reload()`, not `append()` or `prepend()`.

Choose the binding based on the mode you need:

- **`mode: 'replace'`** — attach `mix={liveFrame({ topic, target, targetFrame: 'self' })}` inside a `<Frame>` or call [`connectLiveFrame`](./api/client/functions/connectLiveFrame.md) with a `FrameHandle`. Incoming HTML replaces the frame content, and `live-frame:resync` triggers `frame.reload()`.
- **`mode: 'append'` or `'prepend'`** — attach `mix={liveFrame({ topic, target })}` directly to a concrete container element (`<ul>`, `<div>`, `<tbody>`). Leaving `targetFrame` as `'none'` (default) applies patches to the element. Requesting `append` or `prepend` with only a `FrameHandle` and no `element` throws an explicit error.

You can still combine incremental `append`/`prepend` updates with frame-level resync by placing `mix={liveFrame({ topic, target, targetFrame: 'self' })}` on the container element inside the `<Frame>`: `append`/`prepend` mutate the container element, while `live-frame:resync` reloads the enclosing `<Frame>`.

## Multiplexing with `<LiveFrameProvider>`

Every subscription registered on the same `LiveFrameClient` coalesces in a microtask (`queueMicrotask`) before opening or updating the underlying `EventSource`:

1. Two regions mounting in the same render pass (`alpha` and `beta`) trigger one `GET /_live/frames?topic=alpha&topic=beta` request.
2. When a region unmounts, its subscription is removed and the connection reconciles on the next microtask.
3. When the last subscription is removed, the client closes the `EventSource` and resets to `idle`.

## Guarantee → test

| Guarantee | Verified in |
| --- | --- |
| Explicit broker/PubSub composition without globals | [`test/server/broker.test.ts`](../test/server/broker.test.ts) |
| Topic/target validation and mode guards | [`test/shared/protocol.test.ts`](../test/shared/protocol.test.ts) |
| `FrameHandle.replace()` vs. container `append`/`prepend` | [`test/client/patch.test.ts`](../test/client/patch.test.ts) |
| Microtask coalescing & multi-frame multiplexing on one `EventSource` | [`test/client/connection.test.ts`](../test/client/connection.test.ts), [`test/e2e/live-frames.test.e2e.ts`](../test/e2e/live-frames.test.e2e.ts) |
| Context sharing via `<LiveFrameProvider>` and `liveFrame()` lifecycle | [`test/client/mixin.test.tsx`](../test/client/mixin.test.tsx) |
