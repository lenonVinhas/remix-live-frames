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

- **`mode: 'replace'` on a whole frame** — subscribe from a component **outside** the `<Frame>`, with [`connectLiveFrame`](./api/client/functions/connectLiveFrame.md) and `handle.frames.get(name)`. Incoming HTML replaces the frame content, and `live-frame:resync` triggers `frame.reload()`. A `liveFrame()` mixin inside the frame receives only one `replace`, because the new content removes its element.
- **`mode: 'append'` or `'prepend'`** — attach `mix={liveFrame({ topic, target })}` directly to a concrete container element (`<ul>`, `<div>`, `<tbody>`). Patches apply to the element. Requesting `append` or `prepend` with only a `FrameHandle` and no `element` throws an explicit error.

A region keeps its subscription through `replace`, because patches change what is inside the element. On `live-frame:resync` the client reloads the `<Frame>` around it. To replace a whole `<Frame>` instead, subscribe its handle from outside with `connectLiveFrame()`.

## Interactive components

A patch published with `publishHtml` or `publishUnsafeHtml` is static markup: the sanitizer removes the script that hydration needs. To send a `clientEntry` component that works, render it on the server and publish the result with `publishRendered`, into a `<Frame>`:

```tsx
import { connectLiveFrame } from 'remix-live-frames/client'
import type { LiveFrameClient } from 'remix-live-frames/client'
import type { FrameHandle } from 'remix/component'
import type { LiveFrameBroker } from 'remix-live-frames/server'

declare let broker: LiveFrameBroker
declare let client: LiveFrameClient
declare let frame: FrameHandle
declare let renderCounter: () => Promise<Response>

// Server: render as you would for the frame's own route, e.g. `context.render(<Counter />)`.
await broker.publishRendered('counter', 'counter', await (await renderCounter()).text())

// Browser, in a clientEntry outside the frame: `handle.frames.get('counter')`.
connectLiveFrame({ client, topic: 'counter', target: 'counter', frame })
```

The component hydrates, also when the page had not loaded its code, and keeps its state when a later render only changes its props. This works under Trusted Types too.

- **Only through a frame handle.** Remix hydrates what enters by a `<Frame>`. A `liveFrame()` region applies to an element, where the content stays inert and the client reports it.
- **Never publish as rendered anything you did not render.** It is applied without sanitizing and names the modules the browser loads. User data passed as props or children is escaped by the renderer; `innerHTML` with user content is not.
- **Everyone on the topic gets the same render.** When each user must see something different, do not send HTML: keep the data per user and reload the frame.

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
