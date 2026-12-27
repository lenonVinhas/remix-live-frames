import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import type { LiveFrameClientOptions } from '../../src/client/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
const hello = (heartbeatMs: number | null) => JSON.stringify({ protocol: 1, heartbeatMs })

async function open(t: any, options: Partial<LiveFrameClientOptions> = {}) {
  let { sources, factory } = fakeEventSources()
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    backoff: { baseDelayMs: 1, maxDelayMs: 1 },
    ...options,
  })
  t.after(() => client.close())
  client.subscribe({ topic: 'a', target: 'a' })
  await sleep()
  return { sources, client }
}

/** Gives the client a `window` and a `document` to listen on. */
function fakePage(t: any) {
  let scope = globalThis as any
  let window = Object.assign(new EventTarget(), { location: { href: 'http://localhost/' } })
  let document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  scope.window = window
  scope.document = document
  t.after(() => {
    delete scope.window
    delete scope.document
  })
  return { window, document }
}

describe('a connection that goes silent', () => {
  it('is replaced when heartbeats stop', async (t) => {
    let { sources } = await open(t)
    sources[0]!.emit('open')
    sources[0]!.emit('live-frame:hello', hello(20))
    await sleep(120)
    assert.ok(sources.length >= 2)
    assert.equal(sources[0]!.closed, true)
  })

  it('is kept while heartbeats arrive', async (t) => {
    let { sources } = await open(t)
    sources[0]!.emit('open')
    sources[0]!.emit('live-frame:hello', hello(40))
    for (let n = 0; n < 10; n++) {
      await sleep(20)
      sources[0]!.emit('live-frame:heartbeat', '0')
    }
    assert.equal(sources.length, 1)
  })

  it('is kept when the server sends no heartbeats', async (t) => {
    let { sources } = await open(t, { connectTimeoutMs: 20 })
    sources[0]!.emit('open')
    sources[0]!.emit('live-frame:hello', hello(null))
    await sleep(80)
    assert.equal(sources.length, 1)
  })

  it('is replaced when it never opens', async (t) => {
    let { sources } = await open(t, { connectTimeoutMs: 20 })
    await sleep(60)
    assert.ok(sources.length >= 2)
  })
})

describe('coming back to a page', () => {
  it('reconnects a page restored from the back/forward cache', async (t) => {
    let { window } = fakePage(t)
    let { sources } = await open(t)
    sources[0]!.emit('open')
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    assert.equal(sources.length, 2)
    assert.equal(sources[0]!.closed, true)
  })

  it('reconnects when the network comes back, even if the connection looks open', async (t) => {
    let { window } = fakePage(t)
    let { sources } = await open(t)
    sources[0]!.emit('open')
    window.dispatchEvent(new Event('online'))
    assert.equal(sources.length, 2)
  })

  it('checks on return to a tab whose timers were frozen', async (t) => {
    let { document } = fakePage(t)
    let now = Date.now()
    let realNow = Date.now
    t.after(() => (Date.now = realNow))
    let { sources } = await open(t)
    sources[0]!.emit('open')
    sources[0]!.emit('live-frame:hello', hello(60_000))
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(sources.length, 1)
    Date.now = () => now + 3_600_000
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(sources.length, 2)
  })

  it('stops listening once the client is closed', async (t) => {
    let { window } = fakePage(t)
    let { sources, client } = await open(t)
    client.close()
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    window.dispatchEvent(new Event('online'))
    assert.equal(sources.length, 1)
  })
})

describe('topics over the server limit', () => {
  it('are reported, and never resumed as if they had been live', async (t) => {
    let errors: unknown[] = []
    let rejected: unknown[] = []
    let { sources, client } = await open(t, { onError: (error) => errors.push(error) })
    client.events.addEventListener('rejected', (event) => rejected.push((event as CustomEvent).detail))
    client.subscribe({ topic: 'c', target: 'c' })
    client.subscribe({ topic: 'b', target: 'b' })
    await sleep()
    // Subscription order, so the server keeps the regions that asked first.
    assert.deepEqual(new URL(sources[1]!.url).searchParams.getAll('topic'), ['a', 'c', 'b'])

    let detail = { topics: ['b'], reason: 'too_many_topics', limit: 2 }
    sources[1]!.emit('open')
    sources[1]!.emit('live-frame:patch', JSON.stringify({ topic: 'a', target: 'a', mode: 'replace', html: '', timestamp: 0 }), 'e1-1')
    sources[1]!.emit('live-frame:rejected', JSON.stringify(detail))
    assert.deepEqual(rejected, [detail])
    assert.equal(errors.length, 1)

    client.subscribe({ topic: 'd', target: 'd' })
    await sleep()
    assert.deepEqual(new URL(sources[2]!.url).searchParams.getAll('skipReplay'), ['b', 'd'])
  })
})

describe('topics that do not fit in a URL', () => {
  it('are left out and reported, and the others still connect', async (t) => {
    let rejected: any[] = []
    let { sources, client } = await open(t)
    client.events.addEventListener('rejected', (event) => rejected.push((event as CustomEvent).detail))
    let long = Array.from({ length: 32 }, (_, n) => `${n}-`.padEnd(128, 'ã'))
    for (let topic of long) client.subscribe({ topic, target: 't' })
    await sleep()
    let url = sources[1]!.url
    assert.ok(url.length <= 8000, String(url.length))
    let sent = new URL(url).searchParams.getAll('topic')
    assert.ok(sent.length > 1)
    assert.equal(sent[0], 'a')
    assert.equal(rejected[0].reason, 'url_too_long')
    assert.equal(sent.length + rejected[0].topics.length, 33)
    client.subscribe({ topic: long[0]!, target: 'again' })
    await sleep()
    // Nothing changed for the server, so the connection stays.
    assert.equal(sources.length, 2)
  })
})
