import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import type { LiveFrameClientOptions } from '../../src/client/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

/** A window and a document whose visibility the test controls, as if served over `protocol`. */
function page(t: any, protocol = 'http/1.1') {
  let previous = { window: (globalThis as any).window, document: (globalThis as any).document }
  let document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  ;(globalThis as any).window = new EventTarget()
  ;(globalThis as any).document = document
  let entries = performance.getEntriesByType
  performance.getEntriesByType = ((type: string) =>
    type === 'navigation' ? [{ nextHopProtocol: protocol }] : []) as unknown as typeof entries
  t.after(() => {
    Object.assign(globalThis, previous)
    performance.getEntriesByType = entries
  })
  return (visibilityState: 'visible' | 'hidden') => {
    document.visibilityState = visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  }
}

async function setup(options: Partial<LiveFrameClientOptions> = {}) {
  let { sources, factory } = fakeEventSources()
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    initialEventId: 'e-1',
    closeHiddenAfterMs: 30,
    ...options,
  })
  client.subscribe({ topic: 'a', target: 'a', onPatch: () => {} })
  await sleep()
  sources[0]!.emit('open')
  return { sources, client }
}

describe('a hidden tab', () => {
  it('lets its connection go and resumes where it stopped', async (t) => {
    let show = page(t)
    let { sources, client } = await setup()
    t.after(() => client.close())
    show('hidden')
    assert.equal(sources[0]!.closed, false)
    await sleep(60)
    assert.equal(sources[0]!.closed, true)
    assert.equal(client.status, 'idle')
    show('visible')
    assert.equal(sources.length, 2)
    assert.match(sources[1]!.url, /lastEventId=e-1/)
  })

  it('keeps it when shown again in time', async (t) => {
    let show = page(t)
    let { sources, client } = await setup()
    t.after(() => client.close())
    show('hidden')
    show('visible')
    await sleep(60)
    assert.equal(sources[0]!.closed, false)
    assert.equal(sources.length, 1)
  })

  it('opens nothing while paused, whatever happens', async (t) => {
    let show = page(t)
    let { sources, client } = await setup()
    t.after(() => client.close())
    show('hidden')
    await sleep(60)
    client.subscribe({ topic: 'b', target: 'b', onPatch: () => {} })
    window.dispatchEvent(new Event('online'))
    await sleep()
    assert.equal(sources.length, 1)
    show('visible')
    assert.match(sources[1]!.url, /topic=b/)
  })

  it('keeps the connection when it has no point to resume from', async (t) => {
    let show = page(t)
    let { sources, client } = await setup({ initialEventId: null })
    t.after(() => client.close())
    show('hidden')
    await sleep(60)
    assert.equal(sources[0]!.closed, false)
  })

  for (let [protocol, pauses] of [['http/1.1', true], ['h2', false], ['h3', false]] as const) {
    it(`by default, pauses over ${protocol}: ${pauses}`, async (t) => {
      let show = page(t, protocol)
      let timers: number[] = []
      let original = globalThis.setTimeout
      let { sources, client } = await setup({ closeHiddenAfterMs: undefined })
      t.after(() => client.close())
      globalThis.setTimeout = ((fn: () => void, ms: number) => (timers.push(ms), original(fn, ms))) as typeof original
      show('hidden')
      globalThis.setTimeout = original
      assert.equal(timers.includes(5_000), pauses)
      assert.equal(sources[0]!.closed, false)
    })
  }
})
