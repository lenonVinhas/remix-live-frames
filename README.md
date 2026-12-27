# remix-live-frames

[![npm version](https://img.shields.io/npm/v/remix-live-frames)](https://www.npmjs.com/package/remix-live-frames)
[![npm downloads](https://img.shields.io/npm/dm/remix-live-frames)](https://www.npmjs.com/package/remix-live-frames)
[![CI](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml/badge.svg)](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Real-time HTML fragment updates for [Remix 3](https://remix.run) `<Frame>` regions over Server-Sent Events (SSE). Publish an HTML fragment from the server and it lands in the target DOM region in every connected browser — with no polling, no WebSocket server, and zero heavy runtime dependencies.

> **Status: `0.x` pre-release.** Minor releases may adjust APIs until `1.0.0`; all changes are tracked in [`CHANGELOG.md`](./CHANGELOG.md).

## How it works

```text
  Action / Job ─▶ publishHtml() ─▶ LiveFrameBroker ─▶ LiveFramePubSub (memory or custom)
                                         │
                                  text/event-stream
                                  (heartbeat + retry + Last-Event-ID)
                                         ▼
                        Single multiplexed EventSource
                                         │
             ┌───────────────────────────┴───────────────────────────┐
             ▼                                                       ▼
     Remix <FrameHandle>                                    Host Element (<ul>, <div>)
   replace() · reload() on resync                        replace() · append() · prepend()
```

## Why `remix-live-frames`

- **Web Standards only** — built on `ReadableStream`, `TextEncoder`, `EventSource`, `AbortSignal`, `Response`, and `EventTarget`, paired with official `remix` (`^3.4.0`) modules.
- **Multiplexed by default** — multiple `<Frame>`s or `liveFrame()` regions under `<LiveFrameProvider>` coalesce via microtask onto **one** `EventSource` connection.
- **Resilient** — `Last-Event-ID` replay with bounded history, `live-frame:resync` fallback (`frame.reload()`), exponential backoff + jitter, offline/online pause, heartbeats, and deterministic `AbortSignal` cleanup.
- **XSS-safe by default** — server publishing uses `SafeHtml` (`remix/html-template`), and the client strips dangerous tags, `on*` handlers, and dangerous URL schemes via an inert `<template>` before touching the DOM.
- **Pluggable Pub/Sub** — ships with a leak-free in-memory adapter and a clean `LiveFramePubSub` contract for Redis, Postgres `LISTEN/NOTIFY`, or NATS.

### When to use it

| Need | Use |
| --- | --- |
| Server pushes small HTML updates (chat, notifications, live dashboards) | **`remix-live-frames`** |
| Client re-fetches on a user action | `Frame.reload()` |
| Bidirectional, sub-50ms messaging (games, collaborative cursors) | WebSocket |
| Infrequent refresh with no live requirement | Polling |

## Install

```sh
npm install remix-live-frames
```

Requires `remix@^3.4.0` (peer dependency) and Node.js `>= 24.3.0`.

## Quickstart (5 minutes)

### 1. Server (`remix/router`)

This snippet is the verbatim source of [`examples/quickstart/app.ts`](https://github.com/lenonVinhas/remix-live-frames/blob/main/examples/quickstart/app.ts), verified by the test suite.

```ts
import { html } from 'remix/html-template'
import { createRouter } from 'remix/router'
import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  liveFramesMiddleware,
} from 'remix-live-frames/server'

export function createQuickstartRouter() {
  let broker = createLiveFrameBroker()
  let router = createRouter({
    middleware: [liveFramesMiddleware(broker)],
  })

  router.get('/_live/frames', createLiveFramesHandler())

  router.post('/messages', async (context) => {
    await context.liveFrames.publishHtml('chat', 'messages', html`<li>Hello!</li>`, {
      mode: 'append',
    })
    return new Response(null, { status: 204 })
  })

  return { router, broker }
}
```

### 2. Client (`remix/component`)

```tsx
import { clientEntry } from 'remix/component'
import type { Handle } from 'remix/component'
import { LiveFrameProvider, createLiveFrameClient, liveFrame } from 'remix-live-frames/client'

export const LiveFeed = clientEntry(import.meta.url, function LiveFeed(handle: Handle) {
  let client = createLiveFrameClient({ endpointUrl: '/_live/frames' })
  handle.signal.addEventListener('abort', () => client.close(), { once: true })

  return () => (
    <LiveFrameProvider client={client}>
      <ul mix={liveFrame({ topic: 'chat', target: 'messages' })} />
    </LiveFrameProvider>
  )
})
```

> **`<Frame>` and modes:** A Remix `<Frame>` is bounded by comment nodes and exposes `replace()` and `reload()`. Use `mode: 'replace'` with `targetFrame: 'self'` (or `connectLiveFrame({ frame })`) for a frame, and put the `liveFrame()` mixin on a concrete host element (`<ul>`, `<div>`, `<tbody>`) for `append` and `prepend`.

## Security

- `publishHtml()` accepts only `SafeHtml` from `remix/html-template` so interpolated values are escaped automatically. Use `publishUnsafeHtml()` only for trusted, pre-sanitized HTML.
- Client `applyFramePatch()` runs `sanitizeFragmentHtml()` before any DOM update unless `trustScripts: true` is set. Pass a custom `sanitizeHtml` function to enforce a stricter allowlist.
- Protect stream routes with `authorize(context, topics)` or `resolveTopics(context)` in `createLiveFramesHandler()`, and keep `maxTopics` bounded (default `32`).

## Package entrypoints

| Entrypoint | Exports |
| --- | --- |
| `remix-live-frames` | Isomorphic shared helpers and types (re-exports `./shared`) |
| `remix-live-frames/shared` | Wire constants, topic/target validation, `parseEventId`, `computeReconnectDelay` |
| `remix-live-frames/server` | `createLiveFrameBroker`, `createMemoryPubSub`, `createSseStream`, `liveFramesMiddleware`, `createLiveFramesHandler` |
| `remix-live-frames/client` | `createLiveFrameClient`, `liveFrame`, `LiveFrameProvider`, `connectLiveFrame`, `applyFramePatch`, `sanitizeFragmentHtml` |

## Documentation

Browse the full index in [`docs/README.md`](./docs/README.md):

| Guide | Topic |
| --- | --- |
| [Concepts](./docs/concepts.md) | Topics, targets, modes, `<Frame>` vs. host element, multiplexing |
| [Wire Protocol](./docs/protocol.md) | SSE framing, `Last-Event-ID`, `retry:`, heartbeats, `live-frame:resync` |
| [Resilience & Lifecycle](./docs/resilience.md) | State machine, exponential backoff + jitter, memory bounds, `AbortSignal` |
| [Security](./docs/security.md) | Threat model, `SafeHtml`, DOM sanitizer, authorization, injection guards |
| [PubSub Adapters](./docs/pubsub-adapters.md) | Implementing `LiveFramePubSub` for Redis, Postgres, or NATS |
| [Testing](./docs/testing.md) | Testing with `router.fetch`, `t.useFakeTimers`, and Chromium E2E |
| [Troubleshooting](./docs/troubleshooting.md) | Common symptoms, causes, and fixes |
| [API Reference](./docs/api/README.md) | Generated TypeDoc reference (`shared`, `server`, `client`) |

## Examples

- [`examples/quickstart`](https://github.com/lenonVinhas/remix-live-frames/tree/main/examples/quickstart) — minimal `remix/router` + SSE server setup.
- [`examples/minimal`](https://github.com/lenonVinhas/remix-live-frames/tree/main/examples/minimal) — full SSR `<Frame>`, `createAssetServer`, Remix hydration, and Chromium E2E test.
- [`examples/chat`](https://github.com/lenonVinhas/remix-live-frames/tree/main/examples/chat) — multi-topic rooms with per-request `authorize`.
- [`examples/custom-pubsub`](https://github.com/lenonVinhas/remix-live-frames/tree/main/examples/custom-pubsub) — cross-broker `LiveFramePubSub` contract implementation.

## Development

```sh
npm run build       # compile to dist/ and rewrite .d.ts specifiers
npm run typecheck   # TypeScript strict check across src, test, and examples
npm test            # server tests + Chromium E2E (Playwright)
npm run test:server # server tests only
npm run docs:api    # regenerate docs/api from TSDoc
npm run docs:check  # TSDoc coverage + documentation links + TS snippets
npm run pack:check  # build + publint + attw package export verification
```

The E2E suite uses Google Chrome when installed on macOS, or Playwright Chromium (`npx playwright install chromium`). Override with `PLAYWRIGHT_CHANNEL`.

## License

[MIT](./LICENSE) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security Policy](./SECURITY.md)
