# Changelog

All notable changes to `remix-live-frames` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). During `0.x`, minor releases may introduce breaking changes until `1.0.0`.

## [0.1.1] - 2026-12-26

### Changed

- Enhanced `README.md` with npm/CI/license badges, architecture flow diagram, complete guide and example links for GitHub and npm, and `author`/search `keywords` metadata in `package.json`.

## [0.1.0] - 2026-12-26

### Added

- Shared protocol (`remix-live-frames` / `remix-live-frames/shared`): wire event constants, `parseEventId`, `validateTopic`, `validateTarget`, `parsePatchPayload`, `parseResyncPayload`, and `computeReconnectDelay` exponential backoff with jitter.
- Server runtime (`remix-live-frames/server`): `createLiveFrameBroker`, `createMemoryPubSub` (bounded per-channel ring buffer, TTL expiration, LRU watermark cap), `createSseStream` (CR/LF sanitization, configurable heartbeats, `AbortSignal` cleanup), `liveFramesMiddleware`, and `createLiveFramesHandler` (`authorize`, `resolveTopics`, `maxTopics`).
- Client runtime (`remix-live-frames/client`): `createLiveFrameClient` (microtask-coalesced multiplexing, monotonic `Last-Event-ID`, offline/online pause, `maxRetries`), `liveFrame` mixin, `<LiveFrameProvider>`, `connectLiveFrame`, `applyFramePatch`, and `sanitizeFragmentHtml` (inert `<template>` DOM sanitizer with fail-closed non-DOM fallback).
- Runnable examples (`examples/quickstart`, `examples/minimal`, `examples/chat`, `examples/custom-pubsub`) with server and Chromium Playwright E2E test suites.
- Documentation suite (`docs/`) with generated TypeDoc API reference, conceptual/protocol/resilience/security/testing/troubleshooting guides, and automated `docs:check` + `pack:check` verification.
