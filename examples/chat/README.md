# Multi-topic Chat Example (`authorize`)

Demonstrates subscribing to multiple topics (`room:general` and `room:alerts`) over one SSE stream while enforcing per-request topic authorization via `createLiveFramesHandler({ authorize })`.

## Run tests

```sh
npm test -- examples/chat/chat.test.ts
```
