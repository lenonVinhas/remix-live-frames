# remix-live-frames

[![npm version](https://img.shields.io/npm/v/remix-live-frames)](https://www.npmjs.com/package/remix-live-frames)
[![CI](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml/badge.svg)](https://github.com/lenonVinhas/remix-live-frames/actions/workflows/ci.yml)
[![Remix](https://img.shields.io/badge/Remix-%5E3.4.0-black)](https://remix.run)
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
- **No gap after the page loads** — `broker.cursor()` and `initialEventId` deliver what was published while the page was [loading](./docs/resilience.md#before-the-first-connection).
- **Access and load** — disconnect a user whose access was revoked, stop on `401`/`403`, bounded connections and memory, spread reconnects.
- **Nothing fails quietly** — show on the page that it stopped being live with `liveStatus()`, and follow connections and drops on the server with `onEvent`.
- **Strict security** — works under Trusted Types, with an optional allowlist sanitizer for HTML written by users.
- **Interactive updates** — send server-rendered components that hydrate, with `publishRendered()`.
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

Requires `remix@^3.4.0` (peer dependency) and Node.js `>= 24.3.0` or Bun `>= 1.4.3`.

## Tutorial: a live list, from `remix new`

Two browser windows, one list: what is sent in one appears in both. Every file below is copied into a new application and run in a browser by [`scripts/install-test.mjs`](https://github.com/lenonVinhas/remix-live-frames/blob/main/scripts/install-test.mjs).

```sh
npx remix@3 new live-demo
```

```sh
cd live-demo && npm install && npm install remix-live-frames
```

### 1. Serve the library to the browser

The asset server only serves the packages you name.

<!-- app-edit: app/assets.ts -->

```diff
-  allowPackages: ['remix'],
+  allowPackages: ['remix', 'remix-live-frames'],
```

### 2. Create the broker

One per server process. It keeps the open connections.

<!-- app-file: app/live.ts -->

<!-- docs-check:ignore -->

```ts
import { createLiveFrameBroker } from 'remix-live-frames/server'

export const broker = createLiveFrameBroker()

// Your database, in a real application.
export const messages = ['Welcome!']
```

### 3. Declare the routes

<!-- app-file: app/routes.ts -->

<!-- docs-check:ignore -->

```ts
import { get, post, route } from 'remix/routes'

export const routes = route({
  assets: get('/assets/*path'),
  home: get('/'),
  list: get('/frames/messages'),
  send: post('/messages'),
  live: get('/_live/frames'),
})
```

### 4. Answer them

<!-- app-file: app/actions/controller.tsx -->

<!-- docs-check:ignore -->

```tsx
import { Frame } from 'remix/component'
import { html } from 'remix/html-template'
import { createController } from 'remix/router'
import { createLiveFramesHandler } from 'remix-live-frames/server'

import { assets } from '../assets.ts'
import { broker, messages } from '../live.ts'
import { routes } from '../routes.ts'
import { Document } from './document.tsx'
import { Messages } from './public/messages.tsx'

const stream = createLiveFramesHandler(broker)

export default createController(routes, {
  actions: {
    async assets(context) {
      return (await assets.fetch(context.request)) ?? new Response('Not Found', { status: 404 })
    },

    home(context) {
      return context.render(
        <Document title="Messages">
          <Frame name="messages" src={routes.list.href()} />
        </Document>,
      )
    },

    async list(context) {
      // Taken before reading the data: nothing published from here on is lost.
      let cursor = await broker.cursor()
      return context.render(<Messages messages={[...messages]} cursor={cursor} />)
    },

    async send(context) {
      let text = String((await context.request.formData()).get('text') ?? '').trim()
      if (!text || text.length > 200) return new Response('Invalid message', { status: 400 })
      messages.push(text)
      await broker.publishHtml('chat', 'messages', html`<li>${text}</li>`, { mode: 'append' })
      return new Response(null, { status: 204 })
    },

    live(context) {
      return stream(context)
    },
  },
})
```

`publishHtml` takes what `html` returns, so what a user types is escaped. Before going to production, say who may listen: see [`authorize`](./docs/security.md).

### 5. Receive in the browser

<!-- app-file: app/actions/public/messages.tsx -->

<!-- docs-check:ignore -->

```tsx
import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'
import { LiveFrameProvider, createLiveFrameClient, liveFrame, liveStatus } from 'remix-live-frames/client'

import { routes } from '../../routes.ts'

export const Messages = clientEntry(
  import.meta.url,
  function Messages(handle: Handle<{ messages: string[]; cursor: string | null }>) {
    let client = createLiveFrameClient({
      endpointUrl: routes.live.href(),
      initialEventId: handle.props.cursor,
    })
    handle.signal.addEventListener('abort', () => client.close(), { once: true })

    return () => (
      <LiveFrameProvider client={client}>
        <p id="status" mix={liveStatus()} />
        <ul id="messages" mix={liveFrame({ topic: 'chat', target: 'messages' })}>
          {handle.props.messages.map((text) => (
            <li>{text}</li>
          ))}
        </ul>
        <form
          mix={on('submit', async (event, signal) => {
            event.preventDefault()
            let form = event.currentTarget
            let response = await fetch(routes.send.href(), { method: 'POST', body: new FormData(form), signal })
            if (response.ok && !signal.aborted) form.reset()
          })}
        >
          <input name="text" aria-label="Message" maxLength={200} required />
          <button type="submit">Send</button>
        </form>
      </LiveFrameProvider>
    )
  },
)
```

### 6. Run

```sh
npm run dev
```

Open the address it prints in two windows and send a message.

### How regions work

- `append` and `prepend` go to a host element (`<ul>`, `<div>`, `<tbody>`) with the `liveFrame()` mixin, as above.
- `replace` also works on a whole `<Frame>`: subscribe from outside it with `connectLiveFrame({ frame })`.
- A page that missed more than the server remembers reloads the `<Frame>` around the region. That is why the list above is inside one.
- `liveStatus()` puts `data-live-status` on its element, so that CSS can show that the page stopped being live.

## Going to production

Read the [production guide](./docs/production.md): proxies, HTTP/2, authorization, more than one server, deploys and accessibility.

## Security

- `publishHtml()` accepts only `SafeHtml` from `remix/html-template` so interpolated values are escaped automatically. Use `publishUnsafeHtml()` only for trusted, pre-sanitized HTML.
- Client `applyFramePatch()` runs `sanitizeFragmentHtml()` before any DOM update unless `trustScripts: true` is set. Pass a custom `sanitizeHtml` function to enforce a stricter allowlist.
- Protect stream routes with `authorize(context, topics)` or `resolveTopics(context)` in `createLiveFramesHandler()`, and keep `maxTopics` bounded (default `32`).

## Package entrypoints

| Entrypoint | Exports |
| --- | --- |
| `remix-live-frames` | Isomorphic shared helpers and types (re-exports `./shared`) |
| `remix-live-frames/shared` | Wire constants, topic/target validation, `parseEventId`, `computeReconnectDelay` |
| `remix-live-frames/testing` | `pubSubContract`, to verify a custom PubSub adapter |
| `remix-live-frames/server` | `createLiveFrameBroker`, `createMemoryPubSub`, `createSseStream`, `liveFramesMiddleware`, `createLiveFramesHandler` |
| `remix-live-frames/client` | `createLiveFrameClient`, `liveFrame`, `liveStatus`, `LiveFrameProvider`, `connectLiveFrame`, `applyFramePatch`, `sanitizeFragmentHtml`, `createAllowlistSanitizer` |

## Documentation

Browse the full index in [`docs/README.md`](./docs/README.md):

| Guide | Topic |
| --- | --- |
| [Production](./docs/production.md) | Proxies, HTTP/2, authorization, scaling, deploys, accessibility |
| [Concepts](./docs/concepts.md) | Topics, targets, modes, `<Frame>` vs. host element, multiplexing |
| [Wire Protocol](./docs/protocol.md) | SSE framing, `Last-Event-ID`, `retry:`, heartbeats, `live-frame:resync` |
| [Resilience & Lifecycle](./docs/resilience.md) | State machine, exponential backoff + jitter, memory bounds, `AbortSignal` |
| [Security](./docs/security.md) | Threat model, `SafeHtml`, DOM sanitizer, authorization, injection guards |
| [PubSub Adapters](./docs/pubsub-adapters.md) | Implementing `LiveFramePubSub` for Redis, Postgres, or NATS |
| [Testing](./docs/testing.md) | Testing with `router.fetch`, `t.useFakeTimers`, and Chromium E2E |
| [Troubleshooting](./docs/troubleshooting.md) | Common symptoms, causes, and fixes |
| [API Reference](./docs/api/README.md) | Generated TypeDoc reference (`shared`, `server`, `client`, `testing`) |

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
npm run runtimes:check # Node, Bun, Deno and Workers against the built package
npm run install:check # README tutorial in a new application, installed from the packed tarball
```

The E2E suite uses Google Chrome when installed on macOS, or Playwright Chromium (`npx playwright install chromium`). Override with `PLAYWRIGHT_CHANNEL`.

## License

[MIT](./LICENSE) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security Policy](./SECURITY.md)
