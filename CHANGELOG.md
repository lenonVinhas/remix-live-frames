# Changelog

All notable changes to `remix-live-frames` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). During `0.x`, minor releases may introduce breaking changes until `1.0.0`.

## [Unreleased]

## [0.2.0] - 2026-12-27

The release for production use. It also fixes two cross-site scripting issues of `0.1.x`, listed under [Security fixes](#security-fixes-in-020).

### Upgrading from 0.1.x

- Upgrade the server and the browser code together: they come from the same package.
- Remove the `targetFrame` option of `liveFrame()`.
- A `<Frame>` around a region is now reloaded after a resync. If you provide `onResync`, it replaces that reload.
- Patches over 256 KiB of HTML now throw: raise `maxPatchBytes` if you need more.
- The sanitizer removes `<link>` and cross-origin `action` / `formaction`.
- If your tests read the stream as text: it starts with a `live-frame:hello` event, and heartbeats are events.
- Custom PubSub adapters: implement `currentEventId()`, and `onGap()` over a network, then run `pubSubContract()`.

### Added

- `closeHiddenAfterMs`: over HTTP/1.x, hidden tabs release their connection and resume when shown.
- A production guide, and a README tutorial that is run against a new application.
- `remix-live-frames/testing`: `pubSubContract()`, conformance checks for PubSub adapters.
- `LiveFramePubSub.onGap()` and the resync reason `transport_gap`: pages refresh when the transport loses messages.
- `broker.publishRendered()`: replace a `<Frame>` with server-rendered content whose `clientEntry` components hydrate, keeping their state across updates.
- `createAllowlistSanitizer()`, a sanitizer that keeps only listed elements and attributes, for HTML written by users.
- `liveStatus()`, a mixin that marks an element with the state of the connection, so a page can show it is not live using CSS only.
- `onEvent` on the broker (`connect`, `disconnect` with its reason, `refused`, `error`) and `broker.getConnectionCount()`.
- `broker.disconnect(key)` and the handler option `connectionKey`, to end a user's open streams on every instance.
- On `401` or `403` the client stops retrying and dispatches `denied`.
- Limits: `maxConnections`, `maxConnectionsPerKey`, `maxPatchBytes` and `createMemoryPubSub`'s `maxHistoryBytes`.
- Reconnections and reloads are spread (`retryJitterRatio`, `recoveryJitterMs`), and replacements in quick succession are applied once.
- Automatic recovery: on `live-frame:resync`, a `liveFrame()` region reloads the `<Frame>` it is in.
- Silent connections are detected and replaced (`connectTimeoutMs` for attempts that never open), and pages restored from the back/forward cache, returning networks and frozen tabs reconnect.
- A `live-frame:rejected` event and a `rejected` client event naming topics that are not being served.
- `broker.cursor()` and the client option `initialEventId`: what is published between rendering the page and opening the stream is no longer lost. `LiveFramePubSub` gained the optional `currentEventId()`.
- A protocol version, sent in a `live-frame:hello` event. A client facing another version closes and dispatches `incompatible`.

### Changed

- **Breaking:** publishing more than 256 KiB of HTML in one patch now throws. Set `maxPatchBytes` to allow more.
- The `retry:` hint now varies per stream, between the configured value and twice it.
- **Breaking:** the `targetFrame` option of `liveFrame()` was removed. With `'self'`, the first `replace` removed the subscribing element and the region went quiet. Patches now always apply to the element.
- `onResync` replaces the automatic reload instead of running next to it.
- Over `maxTopics`, the server serves the first topics instead of answering `400`, which stopped every region on the page.
- The broker sends the heartbeat as a `live-frame:heartbeat` event instead of an SSE comment.
- The sanitizer now removes `<link>` and any `action` / `formaction` pointing to another origin. `<style>` is still kept, because Remix `css()` emits it.

### Fixed

- A connection dropped before its first patch could lose what was published meanwhile: every new connection now gets a resume point.
- With a PubSub adapter without replay, a returning client is told to refresh instead of losing messages quietly.
- Under `require-trusted-types-for 'script'` no update was applied. The client now creates the `remix-live-frames` policy. Where Remix cannot reload a frame under that policy, recovery loads the whole page.
- On Cloudflare Workers, creating the broker at module scope failed to start, because `createMemoryPubSub` generated a random epoch right away.
- On Bun, the stream was closed every 10 seconds. The default heartbeat went from 15 to 8 seconds.
- With a `LiveFramePubSub` over a network, a patch could be sent twice when its live delivery arrived after the replay.
- `append` / `prepend` inside `<svg>` or `<math>` created HTML elements, which did not render.
- Reloading a `<Frame>` kept the nodes added by patches next to the server-rendered ones. `liveFrame()` now removes them after a successful reload, so the reloaded route must render what should remain.
- A client that stopped reading made the server buffer without limit. A stream with more than `maxBufferedBytes` (default 1 MiB, replay excluded) unread is now dropped unless it reads that backlog within 5 seconds; the client reconnects and resumes.
- Passing `onPatch` no longer replaces the DOM update: the patch is applied, then `onPatch` runs. It is still the only handler when no element or frame can take the patch.
- A topic subscribed after the stream opened no longer receives older history, which duplicated items. The client marks it with `skipReplay`, and the server moves the resume point with a `live-frame:cursor` event.
- `live-frame:resync` now carries an `id`, so it is not repeated on every reconnect. Custom `LiveFramePubSub` adapters should return `lastEventId` with an `expired` result.

### Security fixes in 0.2.0

- `sanitizeFragmentHtml` could be bypassed with DOM clobbering: a `<form>` containing a field named `children` or `attributes` kept event handlers, which executed, and `javascript:` URLs. Affects `0.1.0` and `0.1.1` for HTML sent through `publishUnsafeHtml`.
- Without a DOM, `sanitizeFragmentHtml` used a text-based fallback that fuzzing bypassed. It now escapes the whole input.
- `sanitizeFragmentHtml` could be bypassed with mutation XSS: markup that parses into a different tree the second time (for example `math` / `mglyph` / `style` nesting) executed event handlers. Affects `0.1.0` and `0.1.1` for HTML sent through `publishUnsafeHtml`. The sanitizer now repeats parsing and cleaning until the output is stable, and returns `''` if it never is.

## [0.1.1] - 2026-12-26

### Changed

- Enhanced `README.md` with npm/CI/license badges, architecture flow diagram, complete guide and example links for GitHub and npm, and `author`/search `keywords` metadata in `package.json`.

## [0.1.0] - 2026-12-26

### Added

- Shared protocol (`remix-live-frames` / `remix-live-frames/shared`): wire event constants, `parseEventId`, `validateTopic`, `validateTarget`, `parsePatchPayload`, `parseResyncPayload`, and `computeReconnectDelay` exponential backoff with jitter.
- Server runtime (`remix-live-frames/server`): `createLiveFrameBroker`, `createMemoryPubSub` (bounded per-channel ring buffer, TTL expiration, LRU watermark cap), `createSseStream` (CR/LF sanitization, configurable heartbeats, `AbortSignal` cleanup), `liveFramesMiddleware`, and `createLiveFramesHandler` (`authorize`, `resolveTopics`, `maxTopics`).
- Client runtime (`remix-live-frames/client`): `createLiveFrameClient` (microtask-coalesced multiplexing, monotonic `Last-Event-ID`, offline/online pause, `maxRetries`), `liveFrame` mixin, `<LiveFrameProvider>`, `connectLiveFrame`, `applyFramePatch`, and `sanitizeFragmentHtml` (inert `<template>` DOM sanitizer with non-DOM fallback).
- Runnable examples (`examples/quickstart`, `examples/minimal`, `examples/chat`, `examples/custom-pubsub`) with server and Chromium Playwright E2E test suites.
- Documentation suite (`docs/`) with generated TypeDoc API reference, conceptual/protocol/resilience/security/testing/troubleshooting guides, and automated `docs:check` + `pack:check` verification.
