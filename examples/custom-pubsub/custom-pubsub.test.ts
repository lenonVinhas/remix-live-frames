import * as assert from 'remix/assert'
import { html } from 'remix/html-template'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker } from '../../src/server/index.ts'
import { parsePatchPayload } from '../../src/shared/index.ts'
import { createSimulatedBusPubSub, createSimulatedExternalBus } from './pubsub.ts'

/** An expired replay without its resume point, which depends on how many events came before. */
function verdict<result extends object | undefined>(replay: result) {
  if (!replay || !('lastEventId' in replay)) return replay
  let { lastEventId: _, ...rest } = replay
  return rest
}

describe('examples/custom-pubsub (LiveFramePubSub contract across broker instances)', () => {
  it('delivers patches published on broker A to SSE stream on broker B and replays/cleans up', async (t) => {
    let sharedBus = createSimulatedExternalBus({ epoch: 'ext', maxHistoryPerTopic: 2 })
    let pubSubA = createSimulatedBusPubSub(sharedBus)
    let pubSubB = createSimulatedBusPubSub(sharedBus)
    let brokerA = createLiveFrameBroker({ pubSub: pubSubA, defaultRetryMs: null })
    let brokerB = createLiveFrameBroker({ pubSub: pubSubB, defaultRetryMs: null })

    t.after(async () => {
      await brokerA.close()
      await brokerB.close()
    })

    let ac = new AbortController()
    let stream = brokerB.createStream({ topics: ['orders'], signal: ac.signal })
    let reader = stream.getReader()
    let decoder = new TextDecoder()
    await reader.read() // retry directive
    await reader.read() // protocol greeting

    let p1 = await brokerA.publishHtml('orders', 'feed', html`<li>Order #1</li>`, {
      mode: 'append',
    })
    assert.equal(p1.id, 'ext-1')

    let chunk = decoder.decode((await reader.read()).value)
    let id = chunk.match(/^id: (.+)$/m)?.[1]
    let data = chunk.match(/^data: (.+)$/m)?.[1]
    assert.ok(id && data)
    let received = parsePatchPayload(data, id)
    assert.equal(received?.html, '<li>Order #1</li>')
    assert.equal(pubSubB.getSubscriberCount?.(), 1)

    // Disconnect and publish two more while offline (window size = 2: keeps #2 and #3)
    ac.abort()
    assert.equal((await reader.read()).done, true)
    assert.equal(pubSubB.getSubscriberCount?.(), 0)

    await brokerA.publishHtml('orders', 'feed', html`<li>Order #2</li>`, { mode: 'append' })
    await brokerA.publishHtml('orders', 'feed', html`<li>Order #3</li>`, { mode: 'append' })

    // Reconnect from p1 (ext-1) still inside window -> replays ext-2 and ext-3
    let replayOk = await pubSubB.replaySince?.('orders', p1.id)
    assert.equal(replayOk?.status, 'ok')
    if (replayOk?.status === 'ok') {
      assert.deepEqual(
        replayOk.patches.map((p) => p.id),
        ['ext-2', 'ext-3'],
      )
    }

    // Publish #4 so #2 is evicted -> replaying from ext-1 returns expired
    await brokerA.publishHtml('orders', 'feed', html`<li>Order #4</li>`, { mode: 'append' })
    assert.deepEqual(verdict(await pubSubB.replaySince?.('orders', p1.id)), {
      status: 'expired',
      reason: 'history_expired',
    })
  })

  it('replays a quiet topic when the client resumes from another topic\'s event ID', async (t) => {
    let pubSub = createSimulatedBusPubSub(createSimulatedExternalBus({ epoch: 'ext' }))
    t.after(() => pubSub.close?.())
    let patch = { target: 'feed', mode: 'append', html: '<li></li>', timestamp: 0 } as const

    await pubSub.publish('chat', { ...patch, topic: 'chat' })
    await pubSub.publish('chat', { ...patch, topic: 'chat' })
    // One connection follows both topics, so the client keeps a single lastEventId.
    let lastSeen = await pubSub.publish('chat', { ...patch, topic: 'chat' })
    let missed = await pubSub.publish('alerts', { ...patch, topic: 'alerts' })

    assert.deepEqual(await pubSub.replaySince?.('alerts', lastSeen.id), {
      status: 'ok',
      patches: [missed],
    })
  })

  it('does not treat sequence gaps left by other topics as expired history', async (t) => {
    let bus = createSimulatedExternalBus({ epoch: 'ext', maxHistoryPerTopic: 2 })
    let pubSub = createSimulatedBusPubSub(bus)
    t.after(() => pubSub.close?.())
    let patch = { target: 'feed', mode: 'append', html: '<li></li>', timestamp: 0 } as const

    let lastSeen = await pubSub.publish('chat', { ...patch, topic: 'chat' })
    await pubSub.publish('chat', { ...patch, topic: 'chat' })
    let missed = await pubSub.publish('alerts', { ...patch, topic: 'alerts' })

    assert.deepEqual(await pubSub.replaySince?.('alerts', lastSeen.id), {
      status: 'ok',
      patches: [missed],
    })
  })
})
