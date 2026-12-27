# remix-live-frames

[![CI](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml/badge.svg)](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Real-time HTML updates for [Remix 3](https://remix.run) `<Frame>` regions over Server-Sent Events. Publish an HTML fragment from the server and it lands in the right place in every connected browser, with no polling, no WebSocket server and no heavy runtime dependencies.

> **Status: `0.x`, pre-release.** The API may change between minor versions; every change is recorded in the changelog.

## Why

- **Native and small.** Built only on Web Standards (`ReadableStream`, `EventSource`, `AbortSignal`, `Response`) and the official `remix` modules.
- **Targeted.** Patches address a named target (`replace`, `append` or `prepend`), not the whole page.
- **Resilient.** `Last-Event-ID` replay, automatic reconnection with exponential backoff and jitter, heartbeats, deterministic cleanup through `AbortSignal`, and a bounded in-memory history.
- **Safe by default.** Server publishing takes `SafeHtml`, and the client sanitizes every fragment before it touches the DOM.
- **Pluggable.** Bring your own `LiveFramePubSub` (Redis, Postgres, ...) for multi-process deployments.

### When to use it

| Need | Use |
| --- | --- |
| Server pushes small HTML updates (chat, notifications, dashboards) | `remix-live-frames` |
| Client re-fetches on a user action | `Frame.reload()` |
| Bidirectional, low-latency messaging (games, collaborative cursors) | WebSocket |
| Occasional refresh and no live requirement | Polling |

## Install

```sh
npm install remix-live-frames
```

Requires `remix@^3.4.0` as a peer dependency and Node `>=24.3.0`.

## Quickstart (5 minutes)

### 1. Server

This snippet is the verbatim source of [`examples/quickstart/app.ts`](./examples/quickstart/app.ts), which is covered by the test suite.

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

### 2. Client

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

Every `<LiveFrameProvider>` shares one `EventSource`: any number of regions on a page are multiplexed over a single connection.

### 3. See it work

A complete, hydrated app (SSR, asset server, form submission, live updates) lives in [`examples/minimal`](./examples/minimal) and is exercised in real Chromium by the E2E suite.

> **`<Frame>` and modes.** A Remix `<Frame>` is bounded by comment nodes and exposes only `replace()` and `reload()`. Use `mode: 'replace'` with `targetFrame: 'self'` (or `connectLiveFrame({ frame })`) for a frame, and put the `liveFrame()` mixin on a concrete host element (`<ul>`, `<div>`, `<tbody>`) for `append` and `prepend`.

## Security

- `publishHtml()` only accepts `SafeHtml` from `remix/html-template`, so interpolated values are escaped. `publishUnsafeHtml()` exists for trusted, pre-sanitized markup only.
- The client strips scripts, dangerous tags, inline event handlers and dangerous URLs before applying a patch. Replace the default with `sanitizeHtml` if you need a stricter policy.
- Protect the stream endpoint with the `authorize` option of `createLiveFramesHandler()` and bound the topics a client can request with `maxTopics`.

## Package entrypoints

| Import | Contents |
| --- | --- |
| `remix-live-frames` | Isomorphic shared helpers and types (same as `/shared`) |
| `remix-live-frames/shared` | Protocol constants and validation, `parseEventId`, `computeReconnectDelay` |
| `remix-live-frames/server` | `createLiveFrameBroker`, `createMemoryPubSub`, `createSseStream`, `liveFramesMiddleware`, `createLiveFramesHandler` |
| `remix-live-frames/client` | `createLiveFrameClient`, `liveFrame`, `LiveFrameProvider`, `connectLiveFrame`, `applyFramePatch`, `sanitizeFragmentHtml` |

## Documentation

The documentation index is at [`docs/README.md`](./docs/README.md). Concept, protocol, resilience, security and troubleshooting guides are being added phase by phase; see the index for what is available today.

## Development

```sh
npm run build       # compile to dist/ and rewrite .d.ts specifiers
npm run typecheck
npm test            # server tests + Chromium E2E (needs Playwright browsers)
npm run test:server # server tests only
npm run docs:api    # regenerate docs/api from TSDoc
npm run docs:check  # TSDoc coverage + documentation links + TS snippets
npm run pack:check  # build + publint + attw package export verification
```

The E2E suite uses Google Chrome when it is installed on macOS, otherwise the Playwright Chromium build (`npx playwright install chromium`). Override with `PLAYWRIGHT_CHANNEL`.

## License

[MIT](./LICENSE) — see [CHANGELOG.md](./CHANGELOG.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and [SECURITY.md](./SECURITY.md).
