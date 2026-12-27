# Documentation style guide

- Public documentation is written in **English**. Planning artifacts in the monorepo stay in pt-BR.
- Prefer a runnable example over prose. Code that appears in the README must come from a tested file under `examples/`.
- Use `let` for bindings in snippets, matching the Remix style, and `const` only for true module constants.
- Keep sentences short and active. No marketing adjectives, no emojis.
- State security implications next to the API they affect.
- Link to other docs with relative paths; links are verified by `docs:check` (phase 5).
- Mark unstable behavior explicitly (`0.x`).

## Public surface checklist

Every export below needs TSDoc (phase 2) and a mention in a guide or the API reference.

| Entrypoint | Exports |
| --- | --- |
| `remix-live-frames/shared` | `computeReconnectDelay`, protocol constants and validators, `parseEventId`, patch/resync payload helpers, types |
| `remix-live-frames/server` | `createLiveFrameBroker`, `createMemoryPubSub`, `createSseStream`, `formatSseEvent`, `formatSseComment`, `liveFramesMiddleware`, `createLiveFramesHandler`, `LiveFramesKey`, types |
| `remix-live-frames/testing` | `pubSubContract`, types |
| `remix-live-frames/client` | `createLiveFrameClient`, `liveFrame`, `LiveFrameProvider`, `connectLiveFrame`, `applyFramePatch`, `sanitizeFragmentHtml`, types |
