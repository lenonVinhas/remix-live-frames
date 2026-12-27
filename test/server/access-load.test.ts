import * as assert from 'remix/assert'
import { createRouter } from 'remix/router'
import { describe, it } from 'remix/test'

import {
  LiveFrameLimitError,
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
} from '../../src/server/index.ts'
import type { LiveFrameBrokerOptions, LiveFramePubSub } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

const text = (chunk: Uint8Array | undefined) => new TextDecoder().decode(chunk)

function make(t: any, options: LiveFrameBrokerOptions = {}) {
  let broker = createLiveFrameBroker({ defaultHeartbeatMs: null, defaultRetryMs: null, ...options })
  t.after(() => broker.close())
  return broker
}

const open = (broker: ReturnType<typeof make>, key?: string) =>
  afterHello(broker.createStream({ topics: ['t'], key }))

describe('disconnecting a user', () => {
  it('ends that key and leaves the others', async (t) => {
    let broker = make(t)
    let ana = open(broker, 'ana')
    let bia = open(broker, 'bia')
    await broker.disconnect('ana')
    assert.equal((await ana.read()).done, true)
    await broker.publishUnsafeHtml('t', 't', 'still here')
    assert.ok(text((await bia.read()).value).includes('still here'))
  })

  it('reaches a stream held by another instance', async (t) => {
    let pubSub = createMemoryPubSub()
    // `close` of one broker must not close the shared transport for the other.
    let shared: LiveFramePubSub = { ...pubSub, close: () => {} }
    let a = make(t, { pubSub: shared })
    let b = make(t, { pubSub: shared })
    let ana = open(b, 'ana')
    await a.disconnect('ana')
    assert.equal((await ana.read()).done, true)
    assert.equal(pubSub.getSubscriberCount!(), 0)
  })

  it('keeps the control channel out of reach of clients and publishers', async (t) => {
    let broker = make(t)
    assert.throws(() => broker.createStream({ topics: ['live-frame:control'] }), /reserved/)
    await assert.rejects(async () => broker.publishUnsafeHtml('live-frame:control', 't', 'ana'), /reserved/)
    let router = createRouter()
    router.get('/_live', createLiveFramesHandler(broker))
    let response = await router.fetch('https://example.com/_live?topic=live-frame:control')
    assert.equal(response.status, 400)
  })
})

describe('connection limits', () => {
  it('refuses a stream over the total, and frees the place when one ends', async (t) => {
    let broker = make(t, { maxConnections: 2 })
    let first = open(broker)
    open(broker)
    assert.throws(() => open(broker), LiveFrameLimitError)
    await first.cancel()
    open(broker)
  })

  it('limits each key on its own', async (t) => {
    let broker = make(t, { maxConnectionsPerKey: 1 })
    open(broker, 'ana')
    assert.throws(() => open(broker, 'ana'), LiveFrameLimitError)
    open(broker, 'bia')
  })

  it('answers 429 for a key over its limit and 503 when full, with Retry-After', async (t) => {
    let broker = make(t, { maxConnections: 2, maxConnectionsPerKey: 1 })
    let router = createRouter()
    router.get('/_live', createLiveFramesHandler(broker, { connectionKey: (c) => c.url.searchParams.get('u')! }))
    let get = (user: string) => router.fetch(`https://example.com/_live?topic=t&u=${user}`)
    assert.equal((await get('ana')).status, 200)
    let again = await get('ana')
    assert.equal(again.status, 429)
    assert.ok(Number(again.headers.get('Retry-After')) > 0)
    assert.equal((await get('bia')).status, 200)
    assert.equal((await get('carla')).status, 503)
  })
})

describe('memory limits', () => {
  it('refuses a patch larger than maxPatchBytes', async (t) => {
    let broker = make(t, { maxPatchBytes: 10 })
    await broker.publishUnsafeHtml('t', 't', '1234567890')
    await assert.rejects(async () => broker.publishUnsafeHtml('t', 't', '12345678901'), /maxPatchBytes/)
    // Counted in bytes, not characters.
    await assert.rejects(async () => broker.publishUnsafeHtml('t', 't', 'ããããããã'), /maxPatchBytes/)
  })

  it('drops the oldest history of any topic to stay under maxHistoryBytes', async (t) => {
    let broker = make(t, { pubSub: createMemoryPubSub({ maxHistoryBytes: 5_000 }) })
    let start = await broker.cursor()
    await broker.publishUnsafeHtml('old', 't', 'x'.repeat(1000))
    let middle = await broker.cursor()
    for (let n = 0; n < 3; n++) await broker.publishUnsafeHtml(`new${n}`, 't', 'x'.repeat(1000))

    let lost = afterHello(broker.createStream({ topics: ['old'], lastEventId: start }))
    assert.ok(text((await lost.read()).value).includes('live-frame:resync'))
    let kept = afterHello(broker.createStream({ topics: ['new2'], lastEventId: middle }))
    assert.ok(text((await kept.read()).value).includes('live-frame:patch'))
  })
})

describe('spreading reconnects', () => {
  it('gives each stream its own retry, between the base and twice it', async (t) => {
    let draws = [0, 0.5, 1]
    let broker = make(t, { random: () => draws.shift()! })
    let seen = []
    for (let n = 0; n < 3; n++) {
      let reader = broker.createStream({ topics: ['t'], retryMs: 1000 }).getReader()
      seen.push(text((await reader.read()).value))
    }
    assert.deepEqual(seen, ['retry: 1000\n\n', 'retry: 1500\n\n', 'retry: 2000\n\n'])
  })
})
