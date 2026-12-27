import * as assert from 'remix/assert'
import { createRouter } from 'remix/router'
import { describe, it } from 'remix/test'

import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
} from '../../src/server/index.ts'
import type { LiveFrameBroker } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

async function readFor(broker: LiveFrameBroker, url: string, headers?: Record<string, string>) {
  let router = createRouter()
  router.get('/live', createLiveFramesHandler(broker, { retryMs: null }))
  let abort = new AbortController()
  let response = await router.fetch(
    new Request(`http://localhost/live?${url}`, { headers, signal: abort.signal }),
  )
  let reader = afterHello(response.body!)
  setTimeout(() => abort.abort(), 50)
  let text = ''
  let decoder = new TextDecoder()
  for (;;) {
    let chunk = await reader.read()
    if (chunk.done) return text
    text += decoder.decode(chunk.value)
  }
}

describe('resuming a stream', () => {
  it('does not replay history for a topic the client has just subscribed to', async (t) => {
    let broker = createLiveFrameBroker({ pubSub: createMemoryPubSub({ epoch: 'e' }) })
    t.after(() => broker.close())
    await broker.publishUnsafeHtml('a', 'x', 'a1')
    await broker.publishUnsafeHtml('b', 'x', 'b1')
    await broker.publishUnsafeHtml('a', 'x', 'a2')

    let text = await readFor(broker, 'topic=a&topic=b&lastEventId=e-1&skipReplay=b')
    assert.ok(text.includes('a2'))
    assert.ok(!text.includes('b1'))

    // A native retry sends the header: the topic was already live, so replay it.
    let retried = await readFor(broker, 'topic=a&topic=b&lastEventId=e-1&skipReplay=b', {
      'Last-Event-ID': 'e-1',
    })
    assert.ok(retried.includes('b1'))
  })

  it('moves the cursor past skipped history', async (t) => {
    let broker = createLiveFrameBroker({ pubSub: createMemoryPubSub({ epoch: 'e' }) })
    t.after(() => broker.close())
    await broker.publishUnsafeHtml('a', 'x', 'a1')
    await broker.publishUnsafeHtml('b', 'x', 'b1')

    let text = await readFor(broker, 'topic=a&topic=b&lastEventId=e-1&skipReplay=b')
    assert.ok(text.includes('id: e-2\nevent: live-frame:cursor'))
  })

  it('lets a client resume from the point given by an expired replay', async (t) => {
    let now = 0
    let pubSub = createMemoryPubSub({ epoch: 'e', historyTtlMs: 10, now: () => now })
    t.after(() => pubSub.close?.())
    pubSub.subscribe('a', () => {})
    await pubSub.publish('a', { topic: 'a', target: 'x', mode: 'replace', html: '1', timestamp: 0 })
    now = 100

    let expired = await pubSub.replaySince!('a', 'e-1')
    assert.ok(expired.status === 'expired' && expired.lastEventId)
    assert.equal((await pubSub.replaySince!('a', expired.lastEventId)).status, 'ok')
  })

  for (let [name, lastEventId] of [['expired history', 'e-1'], ['server restart', 'old-7']]) {
    it(`sends a resync only once after ${name}`, async (t) => {
      let broker = createLiveFrameBroker({
        pubSub: createMemoryPubSub({ epoch: 'e', maxHistoryPerChannel: 1 }),
      })
      t.after(() => broker.close())
      if (name === 'expired history') {
        for (let html of ['1', '2', '3']) await broker.publishUnsafeHtml('a', 'x', html)
      }

      let first = await readFor(broker, `topic=a&lastEventId=${lastEventId}`)
      assert.ok(first.includes('live-frame:resync'))
      let id = first.match(/^id: (.+)$/m)?.[1]
      assert.ok(id, 'resync must carry an id')

      let second = await readFor(broker, `topic=a&lastEventId=${id}`)
      assert.ok(!second.includes('live-frame:resync'))
    })
  }
})
