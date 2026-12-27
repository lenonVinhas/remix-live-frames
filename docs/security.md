# Security

Streaming HTML over SSE touches both server trust boundaries and browser DOM insertion. `remix-live-frames` defends both sides by default and fails closed when inputs are malformed or ambiguous.

## Threat model

```mermaid
flowchart LR
  Input[Untrusted input] -->|html template tag| Safe[SafeHtml escaped]
  Safe -->|publishHtml| Broker[LiveFrameBroker]
  Raw[Raw HTML string] -->|publishUnsafeHtml| Broker
  Broker -->|CR/LF stripped id/event| SSE[SSE stream]
  Req[Client GET /_live/frames] -->|validateTopic + maxTopics + authorize| Handler[createLiveFramesHandler]
  SSE -->|parsePatchPayload| Client[LiveFrameClient]
  Client -->|sanitizeFragmentHtml| DOM[Inert template DOM]
```

## Server-side escaping (`publishHtml` vs. `publishUnsafeHtml`)

- Prefer [`publishHtml`](./api/server/interfaces/LiveFrameBroker.md#publishhtml). It requires a `SafeHtml` value created with the `html` tagged template from `remix/html-template`, which automatically HTML-escapes interpolated strings at runtime and rejects plain strings.
- Reserve [`publishUnsafeHtml`](./api/server/interfaces/LiveFrameBroker.md#publishunsafehtml) for trusted, pre-rendered fragments (for example, static markup or server-rendered `<Frame>` partials). Even then, the client sanitizer still runs unless explicitly disabled.

## Client-side HTML sanitization (`sanitizeFragmentHtml`)

Unless `trustScripts: true` is passed, [`applyFramePatch`](./api/client/functions/applyFramePatch.md) runs [`sanitizeFragmentHtml`](./api/client/functions/sanitizeFragmentHtml.md) before any DOM mutation:

- **In browser environments**, it parses the fragment inside an inert `HTMLTemplateElement` (`document.createElement('template')`), recursively traverses elements and nested `<template>` contents, and removes:
  - Disallowed elements: `script`, `iframe`, `object`, `embed`, `applet`, `base`, `animate`, `animatetransform`, `animatemotion`, `set`, and `<meta http-equiv="refresh">` (after entity decoding).
  - Event handler and sandbox-bypass attributes: every `on*` attribute and `srcdoc`.
  - Dangerous URL schemes in `href`, `src`, `xlink:href`, `action`, `formaction`, `poster`, `cite`, `background`, and `srcset` (checked per candidate after decoding numeric/named HTML entities and stripping control/whitespace characters): `javascript:`, `vbscript:`, and scriptable `data:` (`text/html`, `text/xml`, `application/xhtml+xml`, `application/xml`, `image/svg+xml`).
- **Kept on purpose**: `<style>` (Remix `css()` emits it) and forms that submit to the page's own origin. Untrusted `<style>` can restyle the whole page, and an untrusted form can imitate a login, so use a stricter `sanitizeHtml` for HTML written by users. `<link>` and cross-origin form targets are removed.
- **Mutation XSS**: serialized HTML can parse into a different tree. In browsers, the sanitizer parses and cleans its own output until it stops changing, and returns `''` if it does not settle within 10 passes.
- **DOM clobbering**: elements are inspected through their prototypes, so a `<form>` field named `children` or `attributes` cannot hide content from the sanitizer.
- **Without a DOM** (server or non-DOM test environments), there is no HTML parser to rely on, so the whole input is escaped and renders as text. Pass `sanitizeHtml` if you need markup there.
- **Custom policy**: supply `sanitizeHtml` to `createLiveFrameClient()` or `applyFramePatch()` if you want to delegate to a stricter allowlist sanitizer such as DOMPurify.
- **Warning**: never set `trustScripts: true` when any part of a topic can be influenced by untrusted users.

## What user-written HTML can still do

The sanitizer is a blocklist. Besides `<style>` and same-origin forms, it keeps `id` and `name` attributes, which can shadow globals your scripts read, and the `form` attribute, which adds fields to a form elsewhere on the page. For HTML written by users, pass a `sanitizeHtml` with an allowlist.

## Stream authorization and topic limits

`EventSource` connects over plain `GET` requests. Always treat [`createLiveFramesHandler`](./api/server/functions/createLiveFramesHandler.md) as an authenticated endpoint when streams carry private data:

- Use `authorize(context, topics)` to inspect the session or user and return `false` (`403`) or a custom `Response` before opening the stream. The check runs when the stream opens: revoking access does not close a stream that is already open.
- Use `resolveTopics(context)` to derive subscribed topics from server session/claims instead of trusting client `?topic=` query strings.
- Keep `maxTopics` bounded (default `32`; raw parameter ceiling `max(maxTopics * 4, 64)`) to prevent query-parameter flooding.
- `validateTopic` and `validateTarget` trim inputs, enforce length `1–128`, and reject `\r`, `\n`, and `\0` (`RangeError` / `400`).

## URL scheme and SSE frame injection protections

- `createLiveFrameClient` resolves `endpointUrl` and rejects non-`http:` / non-`https:` protocols (such as `javascript:`) with a `TypeError` and closes permanently.
- `formatSseEvent` strips `\r` and `\n` from `id` and `event` headers and prefixes every line of `data` with `data: `, preventing attackers from forging synthetic SSE events through IDs or payloads.

## Package entrypoint boundary

Importing from the root package (`remix-live-frames`) exports **only** isomorphic shared helpers and types (`./shared`), preventing accidental bundling of server modules (`remix-live-frames/server`) or browser DOM code (`remix-live-frames/client`) across environments.

## Guarantee → test

| Guarantee | Verified in |
| --- | --- |
| `SafeHtml` escaping in `publishHtml` | [`test/server/broker.test.ts`](../test/server/broker.test.ts), [`examples/minimal/minimal.test.tsx`](../examples/minimal/minimal.test.tsx) |
| XSS tag, attribute, entity-encoded URL, `srcset`, `<meta>`, SVG animation stripping, and 10-pass fail-closed behavior | [`test/client/patch.test.ts`](../test/client/patch.test.ts) |
| Real Chromium DOM XSS matrix blocking (`window.__matrixXss === undefined`) | [`test/e2e/live-frames.test.e2e.ts`](../test/e2e/live-frames.test.e2e.ts), [`examples/minimal/minimal.test.e2e.ts`](../examples/minimal/minimal.test.e2e.ts) |
| `authorize`, `resolveTopics`, `maxTopics`, raw query cap, and topic rejection | [`test/server/middleware.test.ts`](../test/server/middleware.test.ts) |
| SSE CR/LF frame injection sanitization | [`test/server/sse.test.ts`](../test/server/sse.test.ts) |
| `javascript:` endpoint rejection & root package entrypoint isolation | [`test/client/connection.test.ts`](../test/client/connection.test.ts), [`test/shared/protocol.test.ts`](../test/shared/protocol.test.ts) |

## Rendered content is trusted

`broker.publishRendered()` marks a patch as the output of your renderer. A frame subscription applies it without sanitizing, including under `sanitizeHtml`, so that components hydrate. `publishHtml` and `publishUnsafeHtml` can never set the mark. Treat a call to `publishRendered` like writing the string into your own page: see [Interactive components](./concepts.md#interactive-components).

## HTML written by users: allow, not block

The default sanitizer removes what is known to be dangerous and keeps the rest, which suits markup your own server renders. For HTML that users write, list what may appear instead:

```ts
import { createAllowlistSanitizer, createLiveFrameClient } from 'remix-live-frames/client'

let client = createLiveFrameClient({
  endpointUrl: '/_live/frames',
  sanitizeHtml: createAllowlistSanitizer({ tags: ['img'], attributes: { img: ['src', 'alt'] } }),
})
```

By default it allows text formatting, headings, lists, tables and links. Other elements are replaced by their content; scripts, styles, `<svg>` and `<math>` are removed whole, and no option allows them. `class`, `style`, `id` and `data-*` are dropped unless listed. It replaces the default sanitizer for every patch of that client, so server-rendered components that need `css()` styles belong to another client. It does not apply to content a `<Frame>` reload fetches.

## Content Security Policy and Trusted Types

Updates work under `require-trusted-types-for 'script'`. Allow the two policies the page creates:

```text
Content-Security-Policy: require-trusted-types-for 'script'; trusted-types remix-live-frames remix/multiple-import-maps-polyfill
```

`remix-live-frames` (exported as `LIVE_FRAME_TRUSTED_TYPES_POLICY`) passes text into inert templates, which run nothing; the sanitizer decides what leaves them. The other policy belongs to Remix. No `default` policy is needed, and the stream needs only `connect-src`.

**Limit, from Remix:** `frame.reload()` writes the fetched HTML with `innerHTML`, which Trusted Types refuses. That also affects your own reloads and Remix's client navigation. For its recovery after a resync, this library then loads the whole page again: nothing stays stale, but state held only in the page is lost. To replace a whole frame, the library hands Remix parsed nodes, which its types do not document.

## Revoking access to an open stream

`authorize` runs when a stream opens. To cut streams that are already open, identify them and disconnect:

```ts
import { createLiveFrameBroker, createLiveFramesHandler } from 'remix-live-frames/server'

declare let sessionUserId: (request: Request) => string | undefined
declare let canRead: (userId: string | undefined, topics: readonly string[]) => Promise<boolean>

let broker = createLiveFrameBroker()

export let stream = createLiveFramesHandler(broker, {
  connectionKey: (context) => sessionUserId(context.request),
  authorize: (context, topics) => canRead(sessionUserId(context.request), topics),
})

// After removing the access in your data:
export let revoke = (userId: string) => broker.disconnect(userId)
```

`disconnect()` ends the streams of that key on every instance sharing the transport. The browser reconnects, so `authorize` must already refuse what was revoked. Without `connectionKey`, there is nothing to disconnect.

When the endpoint answers `401` or `403`, the client stops retrying, dispatches `denied` with the status and closes. `EventSource` does not expose the status, so the client learns it with one extra `fetch` of the same URL. A redirect to a login page is not recognized: answer the stream endpoint with `401` or `403`.

