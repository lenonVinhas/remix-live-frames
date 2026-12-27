import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFrameBrokerEvent, LiveFrameBrokerOptions } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function make(t: any, options: LiveFrameBrokerOptions = {}) {
  let events: LiveFrameBrokerEvent[] = []
  let clock = 1_000
  let broker = createLiveFrameBroker({
    defaultHeartbeatMs: null,
    defaultRetryMs: null,
    now: () => clock,
    onEvent: (event) => events.push(event),
    ...options,
  })
  t.after(() => broker.close())
  return { broker, events, tick: (ms: number) => (clock += ms) }
}

const reasons = (events: LiveFrameBrokerEvent[]) =>
  events.flatMap((event) => (event.type === 'disconnect' ? [event.reason] : []))

describe('broker events', () => {
  it('reports who connects and leaves, for how long, and how many remain', async (t) => {
    let { broker, events, tick } = make(t)
    let stream = broker.createStream({ topics: ['a', 'b'], key: 'ana' })
    assert.equal(broker.getConnectionCount(), 1)
    tick(5_000)
    await stream.cancel()
    assert.deepEqual(events, [
      { type: 'connect', key: 'ana', topics: ['a', 'b'], connections: 1 },
      { type: 'disconnect', key: 'ana', topics: ['a', 'b'], connections: 0, reason: 'closed', durationMs: 5_000 },
    ])
    assert.equal(broker.getConnectionCount(), 0)
  })

  it('says why a stream was ended by the server', async (t) => {
    let { broker, events } = make(t)
    broker.createStream({ topics: ['t'], key: 'ana' })
    await broker.disconnect('ana')
    broker.createStream({ topics: ['t'] })
    await broker.close()
    assert.deepEqual(reasons(events), ['revoked', 'shutdown'])
  })

  it('reports a consumer dropped for reading too slowly', async (t) => {
    let { broker, events } = make(t, { maxBufferedBytes: 10, slowConsumerGraceMs: 20 })
    broker.createStream({ topics: ['t'] })
    for (let n = 0; n < 3; n++) await broker.publishUnsafeHtml('t', 't', 'x'.repeat(100))
    await sleep(60)
    assert.deepEqual(reasons(events), ['slow_consumer'])
  })

  it('reports a refused connection', async (t) => {
    let { broker, events } = make(t, { maxConnections: 0 })
    assert.throws(() => broker.createStream({ topics: ['t'], key: 'ana' }))
    assert.deepEqual(events, [{ type: 'refused', key: 'ana', topics: ['t'], connections: 0, scope: 'total' }])
  })

  it('reports a failing transport', async (t) => {
    let failure = new Error('history unavailable')
    let { broker, events } = make(t, {
      pubSub: { ...createMemoryPubSub(), replaySince: () => Promise.reject(failure) },
    })
    let reader = afterHello(broker.createStream({ topics: ['t'], lastEventId: 'e-1' }))
    await reader.read().catch(() => {})
    await sleep(10)
    assert.ok(events.some((event) => event.type === 'error' && event.error === failure))
    assert.deepEqual(reasons(events), ['error'])
  })

  it('is not disturbed by a callback that throws', async (t) => {
    let { broker } = make(t, {
      onEvent: () => {
        throw new Error('bad logger')
      },
    })
    let reader = afterHello(broker.createStream({ topics: ['t'] }))
    await broker.publishUnsafeHtml('t', 't', 'delivered')
    assert.ok(new TextDecoder().decode((await reader.read()).value).includes('delivered'))
  })
})
