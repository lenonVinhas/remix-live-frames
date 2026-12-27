import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'
import type { FrameHandle } from 'remix/component'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
const resync = (topic: string) => JSON.stringify({ topic, reason: 'history_expired' })

function fakeFrame() {
  let frame = {
    reloads: 0,
    finish: [] as Array<() => void>,
    reload() {
      frame.reloads++
      return new Promise<AbortSignal>((resolve) => frame.finish.push(() => resolve(new AbortController().signal)))
    },
  }
  return frame as typeof frame & FrameHandle
}

async function setup() {
  let { sources, factory } = fakeEventSources()
  let errors: unknown[] = []
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    recoveryJitterMs: 0,
    onError: (error) => errors.push(error),
  })
  return { sources, client, errors }
}

describe('recovery after a resync', () => {
  it('reloads each frame once, however many regions and topics ask', async () => {
    let { sources, client } = await setup()
    let frame = fakeFrame()
    client.subscribe({ topic: 'a', target: 'a', recoveryFrame: frame })
    client.subscribe({ topic: 'a', target: 'a2', recoveryFrame: frame })
    client.subscribe({ topic: 'b', target: 'b', frame })
    await sleep()
    sources[0]!.emit('live-frame:resync', resync('a'))
    sources[0]!.emit('live-frame:resync', resync('b'))
    await sleep(60)
    assert.equal(frame.reloads, 1)
    client.close()
  })

  it('reloads once more for a resync that arrives while reloading', async () => {
    let { sources, client } = await setup()
    let frame = fakeFrame()
    client.subscribe({ topic: 'a', target: 'a', recoveryFrame: frame })
    await sleep()
    for (let n = 0; n < 3; n++) {
      sources[0]!.emit('live-frame:resync', resync('a'))
      await sleep(60)
    }
    assert.equal(frame.reloads, 1)
    frame.finish[0]!()
    await sleep(60)
    assert.equal(frame.reloads, 2)
    client.close()
  })

  it('leaves recovery to a region that handles onResync', async () => {
    let { sources, client } = await setup()
    let frame = fakeFrame()
    let handled = 0
    client.subscribe({ topic: 'a', target: 'a', recoveryFrame: frame, onResync: () => void handled++ })
    await sleep()
    sources[0]!.emit('live-frame:resync', resync('a'))
    await sleep(60)
    assert.equal(handled, 1)
    assert.equal(frame.reloads, 0)
    client.close()
  })

  it('reports a region it has no way to recover', async () => {
    let { sources, client, errors } = await setup()
    client.subscribe({ topic: 'a', target: 'a' })
    await sleep()
    sources[0]!.emit('live-frame:resync', resync('a'))
    await sleep(60)
    assert.equal(errors.length, 1)
    client.close()
  })
})

describe('a reload that Trusted Types refuses', () => {
  let refusals = {
    Chromium: "Failed to set the 'innerHTML' property: This document requires 'TrustedHTML' assignment.",
    Firefox: 'Element.innerHTML setter: Sink type mismatch violation blocked by CSP',
    WebKit: 'This assignment requires a TrustedHTML',
  }
  for (let [browser, message] of Object.entries(refusals)) it(`${browser}: loads the page again instead of leaving it stale, and only then`, async (t) => {
    let scope = globalThis as any
    let loads = 0
    scope.window = Object.assign(new EventTarget(), {
      location: { href: 'http://localhost/', reload: () => loads++ },
    })
    t.after(() => delete scope.window)
    let { sources, client, errors } = await setup()
    t.after(() => client.close())
    let failures = [new TypeError('Failed to fetch'), new TypeError(message)]
    let frame = { reload: async () => Promise.reject(failures.shift()) }
    client.subscribe({ topic: 'a', target: 'a', recoveryFrame: frame as any })
    await sleep()
    sources[0]!.emit('live-frame:resync', resync('a'))
    await sleep(60)
    assert.equal(loads, 0)
    sources[0]!.emit('live-frame:resync', resync('a'))
    await sleep(60)
    assert.equal(loads, 1)
    assert.equal(errors.length, 2)
  })
})
