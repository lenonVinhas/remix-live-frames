# Testing Apps That Use `remix-live-frames`

Test across three boundaries using `remix/test`: router/SSE integration (`router.fetch`), unit tests with fake timers and mock `EventSource`, and real Chromium E2E tests (`t.serve` + `createTestServer`).

## 1. Router and SSE stream tests (`router.fetch`)

`router.fetch()` returns a streaming `Response`. Always pass an `AbortController.signal` on the `Request` and abort it at the end of the test so the SSE stream closes deterministically:

```ts
import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { parsePatchPayload } from 'remix-live-frames/shared'
import { createQuickstartRouter } from '../examples/quickstart/app.ts'

describe('live stream endpoint', () => {
  it('delivers published patches and cleans up on abort', async (t) => {
    let { router, broker } = createQuickstartRouter()
    t.after(() => broker.close())

    let ac = new AbortController()
    let response = await router.fetch(
      new Request('https://example.com/_live/frames?topic=chat', { signal: ac.signal }),
    )
    assert.equal(response.status, 200)

    let reader = response.body!.getReader()
    let decoder = new TextDecoder()
    await reader.read() // consume initial `retry:` directive

    await router.fetch('https://example.com/messages', { method: 'POST' })

    let chunk = decoder.decode((await reader.read()).value)
    let id = chunk.match(/^id: (.+)$/m)?.[1]
    let data = chunk.match(/^data: (.+)$/m)?.[1]
    assert.ok(id && data)
    assert.equal(parsePatchPayload(data, id)?.target, 'messages')

    ac.abort()
  })
})
```

See [`examples/chat/chat.test.ts`](../examples/chat/chat.test.ts) and [`test/server/middleware.test.ts`](../test/server/middleware.test.ts) for authorization and query validation tests.

## 2. Reconnect and timer tests (`t.useFakeTimers`)

Inject `eventSourceFactory` and `backoff.random` into [`createLiveFrameClient`](./api/client/functions/createLiveFrameClient.md) together with `t.useFakeTimers()` to test exponential backoff, `Last-Event-ID` propagation, and `maxRetries` without real network waits. See [`test/client/connection.test.ts`](../test/client/connection.test.ts).

## 3. Real browser hydration and E2E tests (`remix test --type e2e`)

Use `createTestServer(router.fetch)` from `remix/node-fetch-server/test` with `t.serve(...)` to run real Chromium hydration, SSE delivery, `FrameHandle.reload()` on resync, and unmount cleanup:

- Close both `app.close()` (which calls `broker.close()` and `assetServer.close()`) and `server.close()` inside the `close()` hook passed to `t.serve(...)`, so open SSE connections terminate before the HTTP server shuts down.
- Poll live DOM assertions with `t.waitFor(...)` rather than fixed sleeps.
- Reference suites: [`examples/minimal/minimal.test.e2e.ts`](../examples/minimal/minimal.test.e2e.ts) and [`test/e2e/live-frames.test.e2e.ts`](../test/e2e/live-frames.test.e2e.ts).
