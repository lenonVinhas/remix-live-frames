import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFramePubSub } from '../../src/server/index.ts'
import { parseResyncPayload } from '../../src/shared/index.ts'
import { afterHello } from '../helpers/stream.ts'

/** A memory transport that can say it lost messages. */
function lossy() {
  let listeners = new Set<(topic?: string) => void>()
  let pubSub: LiveFramePubSub = {
    ...createMemoryPubSub({ epoch: 'g' }),
    onGap(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  return { pubSub, listeners, lose: (topic?: string) => listeners.forEach((listener) => listener(topic)) }
}

const text = async (reader: ReadableStreamDefaultReader<Uint8Array>) =>
  new TextDecoder().decode((await reader.read()).value)

describe('a transport that lost messages', () => {
  it('makes every stream refresh the topics it has, and move its resume point past the loss', async (t) => {
    let { pubSub, lose } = lossy()
    let broker = createLiveFrameBroker({ pubSub, defaultHeartbeatMs: null, defaultRetryMs: null })
    t.after(() => broker.close())
    let reader = afterHello(broker.createStream({ topics: ['a', 'b'] }))
    lose()
    for (let topic of ['a', 'b']) {
      let event = await text(reader)
      assert.match(event, /^id: g-\d+\nevent: live-frame:resync\n/)
      assert.deepEqual(parseResyncPayload(event.match(/data: (.+)/)![1]!), { topic, reason: 'transport_gap' })
    }
  })

  it('limits it to the topic the transport names', async (t) => {
    let { pubSub, lose } = lossy()
    let broker = createLiveFrameBroker({ pubSub, defaultHeartbeatMs: null, defaultRetryMs: null })
    t.after(() => broker.close())
    let other = afterHello(broker.createStream({ topics: ['a'] }))
    let both = afterHello(broker.createStream({ topics: ['a', 'b'] }))
    lose('b')
    assert.ok((await text(both)).includes('"topic":"b"'))
    await broker.publishUnsafeHtml('a', 'a', 'next')
    assert.ok((await text(other)).includes('next'))
  })

  it('waits for a transport that is not answering yet, to give the resume point', async (t) => {
    let { pubSub, lose } = lossy()
    let failures = 2
    let current = pubSub.currentEventId!
    let broker = createLiveFrameBroker({
      pubSub: {
        ...pubSub,
        async currentEventId() {
          if (failures-- > 0) throw new Error('not connected yet')
          return current()
        },
      },
      defaultHeartbeatMs: null,
      defaultRetryMs: null,
    })
    t.after(() => broker.close())
    failures = 0
    let reader = afterHello(broker.createStream({ topics: ['a'] }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    failures = 2
    lose()
    assert.match(await text(reader), /^id: g-\d+\n/)
  })

  it('stops listening when the broker closes', async () => {
    let { pubSub, listeners } = lossy()
    let broker = createLiveFrameBroker({ pubSub })
    assert.equal(listeners.size, 1)
    await broker.close()
    assert.equal(listeners.size, 0)
  })
})
