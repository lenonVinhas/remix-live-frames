import * as assert from 'remix/assert'
import { html } from 'remix/html-template'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFramePubSub } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

async function collectNextChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<string | null> {
  let decoder = new TextDecoder()
  let res = await reader.read()
  return res.done ? null : decoder.decode(res.value)
}

describe('server/broker', () => {
  it('escapes untrusted interpolations via SafeHtml and streams SSE patch events', async () => {
    let pubSub = createMemoryPubSub({ epoch: 'b1' })
    let broker = createLiveFrameBroker({ pubSub, defaultRetryMs: 2_000, retryJitterRatio: 0, defaultHeartbeatMs: 0 })
    let ac = new AbortController()

    let stream = broker.createStream({
      topics: ['room:1'],
      signal: ac.signal,
    })
    let reader = afterHello(stream)

    // Initial retry directive
    let retryChunk = await collectNextChunk(reader)
    assert.equal(retryChunk, 'retry: 2000\n\n')

    let userInput = '<script>alert("xss")</script>'
    await broker.publishHtml('room:1', 'messages', html`<p>${userInput}</p>`, { mode: 'append' })

    let patchChunk = await collectNextChunk(reader)
    assert.ok(patchChunk)
    assert.match(patchChunk, /^id: b1-2\nevent: live-frame:patch\ndata: /)
    assert.ok(patchChunk.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'))
    assert.equal(patchChunk.includes('<script>'), false)

    ac.abort()
    let done = await collectNextChunk(reader)
    assert.equal(done, null)
    assert.equal(pubSub.getSubscriberCount?.('room:1'), 0)
  })

  it('replays missed events on Last-Event-ID and emits live-frame:resync when expired', async () => {
    let pubSub = createMemoryPubSub({ epoch: 'b2', maxHistoryPerChannel: 2 })
    let broker = createLiveFrameBroker({ pubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })

    let p1 = await broker.publishHtml('orders', 'orders-table', html`<tr><td>1</td></tr>`)
    let p2 = await broker.publishHtml('orders', 'orders-table', html`<tr><td>2</td></tr>`)

    // Valid Last-Event-ID replays p2
    let ac1 = new AbortController()
    let stream1 = broker.createStream({
      topics: ['orders'],
      lastEventId: p1.id,
      signal: ac1.signal,
    })
    let reader1 = afterHello(stream1)
    let replayed = await collectNextChunk(reader1)
    assert.ok(replayed)
    assert.match(replayed, new RegExp(`^id: ${p2.id}\nevent: live-frame:patch`))
    assert.ok(replayed.includes('<tr><td>2</td></tr>'))
    ac1.abort()
    await reader1.read()

    // Publish 2 more so p1 is evicted -> Last-Event-ID triggers resync
    await broker.publishHtml('orders', 'orders-table', html`<tr><td>3</td></tr>`)
    await broker.publishHtml('orders', 'orders-table', html`<tr><td>4</td></tr>`)

    let ac2 = new AbortController()
    let stream2 = broker.createStream({
      topics: ['orders'],
      lastEventId: p1.id,
      signal: ac2.signal,
    })
    let reader2 = afterHello(stream2)
    let resyncChunk = await collectNextChunk(reader2)
    assert.ok(resyncChunk)
    assert.match(resyncChunk, /event: live-frame:resync/)
    assert.ok(resyncChunk.includes('"topic":"orders"'))
    assert.ok(resyncChunk.includes('"reason":"history_expired"'))
    ac2.abort()
    await reader2.read()
  })

  it('delegates to a custom pluggable PubSub adapter without global state', async () => {
    let publishedTopics: string[] = []
    let customPubSub: LiveFramePubSub = {
      async publish(topic, patch) {
        publishedTopics.push(topic)
        return { ...patch, id: 'custom-1' }
      },
      subscribe() {
        return () => {}
      },
    }

    let brokerA = createLiveFrameBroker({ pubSub: customPubSub })
    let brokerB = createLiveFrameBroker()

    let resA = await brokerA.publishUnsafeHtml('t1', 'f1', '<b>raw</b>')
    let resB = await brokerB.publishHtml('t1', 'f1', html`<b>safe</b>`)

    assert.equal(resA.id, 'custom-1')
    assert.notEqual(resB.id, 'custom-1')
    assert.deepEqual(publishedTopics, ['t1'])
  })

  it('buffers and deduplicates live patches arriving during async replaySince()', async () => {
    let replayDeferred = Promise.withResolvers<{
      status: 'ok'
      patches: Array<{
        id: string
        topic: string
        target: string
        mode: 'append'
        html: string
        timestamp: number
      }>
    }>()
    let activeListener: ((patch: any) => void) | undefined

    let asyncPubSub: LiveFramePubSub = {
      async publish() {
        throw new Error('unused')
      },
      subscribe(_topic, listener) {
        activeListener = listener
        return () => {
          activeListener = undefined
        }
      },
      replaySince() {
        return replayDeferred.promise
      },
    }

    let broker = createLiveFrameBroker({ pubSub: asyncPubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })
    let ac = new AbortController()
    let stream = broker.createStream({ topics: ['chat'], lastEventId: 'e1-1', signal: ac.signal })
    let reader = afterHello(stream)

    // Live events arrive out-of-order while replaySince is still pending
    activeListener?.({ id: 'e2-3', topic: 'chat', target: 'list', mode: 'append', html: '<li>3</li>', timestamp: 302 })
    activeListener?.({ id: 'e2-2', topic: 'chat', target: 'list', mode: 'append', html: '<li>2</li>', timestamp: 301 })
    activeListener?.({ id: 'e2-1', topic: 'chat', target: 'list', mode: 'append', html: '<li>dup</li>', timestamp: 200 })

    replayDeferred.resolve({
      status: 'ok',
      patches: [
        // Cross-epoch replay: e2-1 (ts 200) vs e1-9 (ts 100) must sort by timestamp -> e1-9 first
        { id: 'e2-1', topic: 'chat', target: 'list', mode: 'append', html: '<li>dup</li>', timestamp: 200 },
        { id: 'e1-9', topic: 'chat', target: 'list', mode: 'append', html: '<li>old</li>', timestamp: 100 },
      ],
    })

    let c0 = await collectNextChunk(reader)
    let c1 = await collectNextChunk(reader)
    let c2 = await collectNextChunk(reader)
    let c3 = await collectNextChunk(reader)
    assert.match(c0!, /^id: e1-9\n/)
    assert.match(c1!, /^id: e2-1\n/)
    assert.match(c2!, /^id: e2-2\n/)
    assert.match(c3!, /^id: e2-3\n/)

    // Subsequent live patch flows directly
    activeListener?.({ id: 'e2-4', topic: 'chat', target: 'list', mode: 'append', html: '<li>4</li>', timestamp: 400 })
    let c4 = await collectNextChunk(reader)
    assert.match(c4!, /^id: e2-4\n/)

    ac.abort()
    await reader.read()
  })

  it('unsubscribes immediately when stream cancels or broker closes while replaySince() is pending', async () => {
    let unsubCount = 0
    let replayDeferred = Promise.withResolvers<{ status: 'ok'; patches: [] }>()
    let asyncPubSub: LiveFramePubSub = {
      async publish() {
        throw new Error('unused')
      },
      subscribe() {
        return () => {
          unsubCount++
        }
      },
      replaySince() {
        return replayDeferred.promise
      },
    }

    let broker = createLiveFrameBroker({ pubSub: asyncPubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })
    let stream1 = broker.createStream({ topics: ['a'], lastEventId: 'e-1' })
    await stream1.cancel('disconnect mid-replay')
    assert.equal(unsubCount, 1)

    let stream2 = broker.createStream({ topics: ['b'], lastEventId: 'e-1' })
    await broker.close()
    assert.equal(unsubCount, 2)

    replayDeferred.resolve({ status: 'ok', patches: [] })
    assert.equal((await afterHello(stream2).read()).done, true)
  })

  it('cleans up subscriptions if replaySince() rejects, orders multi-topic replays, and closes active streams on broker.close()', async (t) => {
    let timers = t.useFakeTimers()
    let unsubCount = 0
    let failingPubSub: LiveFramePubSub = {
      async publish() {
        throw new Error('unused')
      },
      subscribe() {
        return () => {
          unsubCount++
        }
      },
      async replaySince() {
        throw new Error('replay boom')
      },
    }

    let failingBroker = createLiveFrameBroker({ pubSub: failingPubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })
    let failReader = afterHello(failingBroker.createStream({ topics: ['a', 'b'], lastEventId: 'e-1' }))
    let failEnd = await failReader.read()
    assert.equal(failEnd.done, true)
    assert.equal(unsubCount, 2)

    // Multi-topic replay ordering + broker.close() terminating active stream & heartbeat
    let mem = createMemoryPubSub({ epoch: 'ord' })
    let broker = createLiveFrameBroker({ pubSub: mem, defaultRetryMs: null, defaultHeartbeatMs: 5_000 })
    let p1 = await broker.publishHtml('a', 'fa', html`<p>1</p>`)
    await broker.publishHtml('b', 'fb', html`<p>2</p>`)
    await broker.publishHtml('a', 'fa', html`<p>3</p>`)

    // Request topic 'a' before 'b' — replay must still emit ord-2 (b) before ord-3 (a)
    let stream = broker.createStream({ topics: ['a', 'b'], lastEventId: p1.id })
    let reader = afterHello(stream)
    let first = await collectNextChunk(reader)
    let second = await collectNextChunk(reader)
    assert.match(first!, /^id: ord-2\n/)
    assert.match(second!, /^id: ord-3\n/)

    assert.throws(() => broker.createStream({ topics: [] }), /At least one topic/)
    assert.throws(
      () => broker.createResponse(new Request('https://example.com/_live/frames'), { topics: [] }),
      /At least one topic/,
    )

    await broker.close()
    let closed = await reader.read()
    assert.equal(closed.done, true)
    timers.advance(20_000)

    // Creating a stream after broker.close() returns an immediately closed stream; publish rejects
    let postCloseReader = afterHello(broker.createStream({ topics: ['a'] }))
    assert.equal((await postCloseReader.read()).done, true)

    let publishCalls = 0
    let customOnlyPubSub: LiveFramePubSub = {
      async publish(topic, patch) {
        publishCalls++
        return { ...patch, id: 'x-1', topic }
      },
      subscribe() {
        return () => {}
      },
    }
    let b2 = createLiveFrameBroker({ pubSub: customOnlyPubSub })
    await b2.close()
    await assert.rejects(() => b2.publishHtml('a', 't', html`<p>x</p>`), /LiveFrameBroker is closed/)
    await assert.rejects(() => b2.publishUnsafeHtml('a', 't', '<p>x</p>'), /LiveFrameBroker is closed/)
    assert.equal(publishCalls, 0)
  })

  it('cleans up earlier topic subscription when subscribe() throws on a later topic', async () => {
    let unsubCount = 0
    let throwingPubSub: LiveFramePubSub = {
      async publish() {
        throw new Error('unused')
      },
      subscribe(topic) {
        if (topic === 'second') {
          throw new Error('subscribe boom')
        }
        return () => {
          unsubCount++
        }
      },
    }

    let broker = createLiveFrameBroker({ pubSub: throwingPubSub, defaultRetryMs: null, defaultHeartbeatMs: 0 })
    let reader = afterHello(broker.createStream({ topics: ['first', 'second'] }))
    let end = await reader.read()
    assert.equal(end.done, true)
    assert.equal(unsubCount, 1)
  })
})
