import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { parsePatchPayload } from '../../src/shared/index.ts'
import { createQuickstartRouter } from './app.ts'

describe('examples/quickstart (README server snippet)', () => {
  it('streams a published patch to an SSE subscriber', async (t) => {
    let { router, broker } = createQuickstartRouter()
    t.after(() => broker.close())

    let ac = new AbortController()
    let sse = await router.fetch(
      new Request('https://example.com/_live/frames?topic=chat', { signal: ac.signal }),
    )
    assert.equal(sse.status, 200)
    let reader = sse.body!.getReader()
    let decoder = new TextDecoder()
    await reader.read() // initial `retry:` directive
    await reader.read() // protocol greeting

    let post = await router.fetch('https://example.com/messages', { method: 'POST' })
    assert.equal(post.status, 204)

    let text = decoder.decode((await reader.read()).value)
    let id = text.match(/^id: (.+)$/m)?.[1]
    let data = text.match(/^data: (.+)$/m)?.[1]
    assert.ok(id && data)
    let patch = parsePatchPayload(data, id)
    assert.ok(patch)
    assert.equal(patch.topic, 'chat')
    assert.equal(patch.target, 'messages')
    assert.equal(patch.mode, 'append')
    assert.equal(patch.html, '<li>Hello!</li>')

    ac.abort()
  })
})
