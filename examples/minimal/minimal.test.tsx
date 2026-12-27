import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { parsePatchPayload } from '../../src/shared/index.ts'
import { createMinimalApp } from './app.tsx'

describe('examples/minimal (end-to-end SSR Frame + SSE live patch)', () => {
  it('renders <Frame> via SSR, serves compiled assets, and streams escaped live HTML patches on POST /messages', async (t) => {
    let { router, pubSub, close } = createMinimalApp()
    t.after(close)

    // 1. SSR renders home page with resolved <Frame name="messages"> and Remix import map
    let pageResponse = await router.fetch('https://example.com/')
    assert.equal(pageResponse.status, 200)
    let pageHtml = await pageResponse.text()
    assert.ok(pageHtml.includes('Live Messages'))
    assert.ok(pageHtml.includes('Welcome to remix-live-frames!'))
    assert.ok(pageHtml.includes('id="messages-list"'))
    assert.ok(pageHtml.includes('type="importmap"'))
    assert.ok(pageHtml.includes('/assets/'))
    assert.ok(pageHtml.includes('LiveMessageList'))
    assert.ok(pageHtml.includes('maxlength="200"') || pageHtml.includes('maxLength="200"'))

    // Extract module entry script src from rendered HTML and verify asset server serves it
    let scriptMatch = pageHtml.match(/<script[^>]+src="([^"]*\/assets\/[^"]+)"/)
    assert.ok(scriptMatch?.[1], 'Expected compiled browser entry <script src="/assets/...">')
    let assetResponse = await router.fetch(`https://example.com${scriptMatch[1]}`)
    assert.equal(assetResponse.status, 200)
    assert.match(assetResponse.headers.get('Content-Type') ?? '', /javascript/)
    let assetJs = await assetResponse.text()
    assert.ok(assetJs.includes('loadModule'))

    // 2. Client connects to SSE stream for topic=chat
    let ac = new AbortController()
    let sseResponse = await router.fetch(
      new Request('https://example.com/_live/frames?topic=chat', { signal: ac.signal }),
    )
    assert.equal(sseResponse.status, 200)
    assert.equal(sseResponse.headers.get('Content-Type'), 'text/event-stream; charset=utf-8')

    let reader = sseResponse.body!.getReader()
    let decoder = new TextDecoder()

    // Consume initial retry directive
    let retryText = decoder.decode((await reader.read()).value)
    // Each stream draws its own delay.
    assert.match(retryText, /^retry: \d{4}\n\n$/)
    await reader.read() // protocol greeting

    // 3. Submit a new message containing potential XSS characters
    let body = new FormData()
    body.set('message', 'Hello <b>world</b>')
    let postResponse = await router.fetch('https://example.com/messages', {
      method: 'POST',
      body,
    })
    assert.equal(postResponse.status, 204)

    // 4. Verify live SSE patch event arrives safely escaped
    let eventText = decoder.decode((await reader.read()).value)
    let idMatch = eventText.match(/^id: (.+)$/m)
    let dataMatch = eventText.match(/^data: (.+)$/m)
    assert.ok(idMatch?.[1])
    assert.ok(dataMatch?.[1])

    let patch = parsePatchPayload(dataMatch[1], idMatch[1])
    assert.ok(patch)
    assert.equal(patch.topic, 'chat')
    assert.equal(patch.target, 'messages')
    assert.equal(patch.mode, 'append')
    assert.equal(patch.html, '<li>Hello &lt;b&gt;world&lt;/b&gt;</li>')

    // 5. Disconnect cleans up broker subscription
    ac.abort()
    let done = await reader.read()
    assert.equal(done.done, true)
    assert.equal(pubSub.getSubscriberCount?.('chat'), 0)
  })
})
