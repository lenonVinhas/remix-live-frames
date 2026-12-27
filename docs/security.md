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
- **Without a DOM** (SSR or non-DOM test environments), it runs a multi-pass regex fallback capped at `10` passes (`MAX_SANITIZE_PASSES`). If nested tag reconstruction prevents stabilization within 10 passes, it **fails closed** and returns `''`.
- **Custom policy**: supply `sanitizeHtml` to `createLiveFrameClient()` or `applyFramePatch()` if you want to delegate to a stricter allowlist sanitizer such as DOMPurify.
- **Warning**: never set `trustScripts: true` when any part of a topic can be influenced by untrusted users.

## Stream authorization and topic limits

`EventSource` connects over plain `GET` requests. Always treat [`createLiveFramesHandler`](./api/server/functions/createLiveFramesHandler.md) as an authenticated endpoint when streams carry private data:

- Use `authorize(context, topics)` to inspect the session or user and return `false` (`403`) or a custom `Response` before opening the stream.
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
