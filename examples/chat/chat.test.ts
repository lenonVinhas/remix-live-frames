import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { parsePatchPayload } from '../../src/shared/index.ts'
import { createChatApp } from './app.ts'

describe('examples/chat (multi-topic + authorize)', () => {
  it('rejects unauthorized topics with 403 and streams authorized multi-topic patches', async (t) => {
    let { router, broker } = createChatApp()
    t.after(() => broker.close())

    let denied = await router.fetch(
      new Request('https://example.com/_live/frames?topic=room:general&topic=room:vip', {
        headers: { 'x-chat-rooms': 'general' },
      }),
    )
    assert.equal(denied.status, 403)

    let ac = new AbortController()
    let sse = await router.fetch(
      new Request('https://example.com/_live/frames?topic=room:general&topic=room:alerts', {
        headers: { 'x-chat-rooms': 'general,alerts' },
        signal: ac.signal,
      }),
    )
    assert.equal(sse.status, 200)

    let reader = sse.body!.getReader()
    let decoder = new TextDecoder()
    await reader.read() // retry directive
    await reader.read() // protocol greeting

    let generalBody = new FormData()
    generalBody.set('author', 'Ana')
    generalBody.set('text', 'Hi <script>alert(1)</script>')
    let postGeneral = await router.fetch('https://example.com/rooms/general/messages', {
      method: 'POST',
      body: generalBody,
    })
    assert.equal(postGeneral.status, 204)

    let alertBody = new FormData()
    alertBody.set('author', 'System')
    alertBody.set('text', 'Deploy complete')
    let postAlerts = await router.fetch('https://example.com/rooms/alerts/messages', {
      method: 'POST',
      body: alertBody,
    })
    assert.equal(postAlerts.status, 204)

    let readPatch = async () => {
      let chunk = decoder.decode((await reader.read()).value)
      let id = chunk.match(/^id: (.+)$/m)?.[1]
      let data = chunk.match(/^data: (.+)$/m)?.[1]
      assert.ok(id && data)
      let patch = parsePatchPayload(data, id)
      assert.ok(patch)
      return patch
    }

    let first = await readPatch()
    let second = await readPatch()
    assert.equal(first.topic, 'room:general')
    assert.equal(first.target, 'messages-general')
    assert.ok(first.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.equal(second.topic, 'room:alerts')
    assert.equal(second.target, 'messages-alerts')

    ac.abort()
  })
})
