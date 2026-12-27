import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'

describe('constraints of other runtimes', () => {
  // Workers refuse random values outside a request, where applications create the broker.
  it('creates a pub/sub without generating random values', async (t) => {
    let random = t.mock.method(crypto, 'randomUUID')
    let pubSub = createMemoryPubSub()
    assert.equal(random.mock.calls.length, 0)
    let first = await pubSub.publish('t', { topic: 't', target: 'x', mode: 'replace', html: '', timestamp: 0 })
    let second = await pubSub.publish('t', { topic: 't', target: 'x', mode: 'replace', html: '', timestamp: 0 })
    assert.equal(first.id.split('-')[0], second.id.split('-')[0])
  })

  // Bun.serve closes a connection that is silent for 10 seconds.
  it('sends the default heartbeat more often than every 10 seconds', async (t) => {
    let broker = createLiveFrameBroker()
    t.after(() => broker.close())
    let intervals = t.mock.method(globalThis, 'setInterval')
    let reader = broker.createStream({ topics: ['t'] }).getReader()
    let delay = intervals.mock.calls[0]!.arguments[1] as number
    await reader.cancel()
    assert.ok(delay < 10_000, `${delay}`)
  })
})
