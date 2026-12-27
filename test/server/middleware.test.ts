import * as assert from 'remix/assert'
import { html } from 'remix/html-template'
import { createRouter } from 'remix/router'
import { get, post, route } from 'remix/routes'
import { describe, it } from 'remix/test'

import {
  LiveFramesKey,
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
  liveFramesMiddleware,
} from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

describe('server/middleware & handler (remix/router integration)', () => {
  it('injects context.liveFrames and streams SSE responses via router.fetch()', async () => {
    let pubSub = createMemoryPubSub({ epoch: 'm1' })
    let broker = createLiveFrameBroker({ pubSub, defaultRetryMs: 1_500, retryJitterRatio: 0, defaultHeartbeatMs: 0 })

    let routes = route({
      live: get('/_live/frames'),
      notify: post('/notify'),
    })

    let router = createRouter({
      middleware: [liveFramesMiddleware(broker)],
    })

    router.get(routes.live, createLiveFramesHandler())
    router.post(routes.notify, async (context) => {
      assert.equal(context.liveFrames, broker)
      assert.equal(context.get(LiveFramesKey), broker)
      await context.liveFrames.publishHtml('alerts', 'toast', html`<p>Saved!</p>`)
      return new Response('ok')
    })

    let ac = new AbortController()
    let sseResponse = await router.fetch(
      new Request('https://example.com/_live/frames?topic=alerts', { signal: ac.signal }),
    )

    assert.equal(sseResponse.status, 200)
    assert.equal(sseResponse.headers.get('Content-Type'), 'text/event-stream; charset=utf-8')
    assert.equal(sseResponse.headers.get('Cache-Control'), 'no-cache, no-transform')
    assert.equal(sseResponse.headers.get('X-Accel-Buffering'), 'no')
    assert.ok(sseResponse.body)

    let reader = afterHello(sseResponse.body)
    let decoder = new TextDecoder()

    let retryChunk = decoder.decode((await reader.read()).value)
    assert.equal(retryChunk, 'retry: 1500\n\n')

    let postRes = await router.fetch('https://example.com/notify', { method: 'POST' })
    assert.equal(postRes.status, 200)

    let patchChunk = decoder.decode((await reader.read()).value)
    assert.match(patchChunk, /event: live-frame:patch/)
    assert.ok(patchChunk.includes('<p>Saved!</p>'))

    ac.abort()
    let done = await reader.read()
    assert.equal(done.done, true)
    assert.equal(pubSub.getSubscriberCount?.('alerts'), 0)
  })

  it('validates topic presence, maxTopics, authorization, and Last-Event-ID fallback', async () => {
    let pubSub = createMemoryPubSub({ epoch: 'm2' })
    let broker = createLiveFrameBroker({ pubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })

    let router = createRouter({
      middleware: [liveFramesMiddleware(broker)],
    })

    router.get(
      '/_live/frames',
      createLiveFramesHandler(undefined, {
        maxTopics: 2,
        authorize(context, topics) {
          if (topics.includes('admin') && context.headers.get('x-role') !== 'admin') {
            return false
          }
          if (topics.includes('custom-401')) {
            return new Response('Auth required', { status: 401 })
          }
          return true
        },
      }),
    )

    // Missing topic -> 400
    let rMissing = await router.fetch('https://example.com/_live/frames')
    assert.equal(rMissing.status, 400)

    // Too many topics: the ones within the limit are served and the rest are named
    let acMany = new AbortController()
    let rTooMany = await router.fetch(
      new Request('https://example.com/_live/frames?topic=c&topic=a&topic=b&topic=admin', {
        signal: acMany.signal,
      }),
    )
    // `admin` is past the limit, so it is neither authorized nor served.
    assert.equal(rTooMany.status, 200)
    let manyReader = afterHello(rTooMany.body!)
    assert.equal(
      new TextDecoder().decode((await manyReader.read()).value),
      'event: live-frame:rejected\ndata: {"topics":["b","admin"],"reason":"too_many_topics","limit":2}\n\n',
    )
    assert.equal(pubSub.getSubscriberCount?.(), 2)
    acMany.abort()

    // Unauthorized -> 403
    let rForbidden = await router.fetch('https://example.com/_live/frames?topic=admin')
    assert.equal(rForbidden.status, 403)

    // Custom Response from authorize -> 401
    let rCustom = await router.fetch('https://example.com/_live/frames?topic=custom-401')
    assert.equal(rCustom.status, 401)

    // Query fallback ?lastEventId=... replays missed patch
    let p1 = await broker.publishHtml('feed', 'list', html`<li>1</li>`)
    let p2 = await broker.publishHtml('feed', 'list', html`<li>2</li>`)

    let ac = new AbortController()
    let rReplay = await router.fetch(
      new Request(`https://example.com/_live/frames?topic=feed&lastEventId=${p1.id}`, {
        signal: ac.signal,
      }),
    )
    assert.equal(rReplay.status, 200)
    let reader = afterHello(rReplay.body!)
    let text = new TextDecoder().decode((await reader.read()).value)
    assert.ok(text.includes(`id: ${p2.id}`))
    assert.ok(text.includes('<li>2</li>'))

    ac.abort()
    await reader.read()

    // Last-Event-ID HTTP header takes precedence over ?lastEventId= query fallback
    let acHeader = new AbortController()
    let rHeader = await router.fetch(
      new Request(`https://example.com/_live/frames?topic=feed&lastEventId=${p2.id}`, {
        headers: { 'Last-Event-ID': p1.id },
        signal: acHeader.signal,
      }),
    )
    assert.equal(rHeader.status, 200)
    let headerReader = afterHello(rHeader.body!)
    let headerText = new TextDecoder().decode((await headerReader.read()).value)
    assert.ok(headerText.includes(`id: ${p2.id}`))
    assert.ok(headerText.includes('<li>2</li>'))
    acHeader.abort()
    await headerReader.read()

    // maxTopics: NaN falls back to default cap instead of disabling validation
    let routerNan = createRouter({ middleware: [liveFramesMiddleware(broker)] })
    routerNan.get('/_live/nan', createLiveFramesHandler(undefined, { maxTopics: Number.NaN }))
    let manyTopics = Array.from({ length: 33 }, (_, i) => `topic=t${i}`).join('&')
    let acNan = new AbortController()
    let rNan = await routerNan.fetch(
      new Request(`https://example.com/_live/nan?${manyTopics}`, { signal: acNan.signal }),
    )
    let nanReader = afterHello(rNan.body!)
    assert.ok(new TextDecoder().decode((await nanReader.read()).value).includes('"limit":32'))
    acNan.abort()

    // Duplicate topics whose unique count fits within maxTopics are allowed
    let acDup = new AbortController()
    let rDup = await router.fetch(
      new Request('https://example.com/_live/frames?topic=feed&topic=feed&topic=feed', {
        signal: acDup.signal,
      }),
    )
    assert.equal(rDup.status, 200)
    acDup.abort()
    await afterHello(rDup.body!).read()

    // Flood of invalid topics past raw limit is rejected with exact rawLimit message before validateTopic
    let flood = Array.from({ length: 1025 }, () => 'topic=').join('&')
    let rFlood = await router.fetch(`https://example.com/_live/frames?${flood}`)
    assert.equal(rFlood.status, 400)
    assert.equal(await rFlood.text(), 'Too many topic parameters in request')

    // Whitespace-only Last-Event-ID header falls back to ?lastEventId= query parameter
    let acBlankHeader = new AbortController()
    let rBlankHeader = await router.fetch(
      new Request(`https://example.com/_live/frames?topic=feed&lastEventId=${p1.id}`, {
        headers: { 'Last-Event-ID': '   ' },
        signal: acBlankHeader.signal,
      }),
    )
    assert.equal(rBlankHeader.status, 200)
    let blankReader = afterHello(rBlankHeader.body!)
    let blankText = new TextDecoder().decode((await blankReader.read()).value)
    assert.ok(blankText.includes(`id: ${p2.id}`))
    acBlankHeader.abort()
    await blankReader.read()

    // resolveTopics returning empty array responds 400
    let rEmptyResolved = createRouter({ middleware: [liveFramesMiddleware(broker)] })
    rEmptyResolved.get('/_live/empty', createLiveFramesHandler(undefined, { resolveTopics: () => [] }))
    let resEmpty = await rEmptyResolved.fetch('https://example.com/_live/empty')
    assert.equal(resEmpty.status, 400)
  })
})
