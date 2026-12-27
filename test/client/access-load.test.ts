import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import type { LiveFrameClientOptions } from '../../src/client/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function setup(t: any, options: Partial<LiveFrameClientOptions> = {}) {
  let { sources, factory } = fakeEventSources()
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    backoff: { baseDelayMs: 1, maxDelayMs: 1 },
    ...options,
  })
  t.after(() => client.close())
  return { sources, client }
}

/** The browser gives up on a response that is not a stream. */
function refuse(source: ReturnType<typeof fakeEventSources>['sources'][number]) {
  source.close()
  source.emit('error')
}

describe('a refused connection', () => {
  for (let status of [401, 403]) {
    it(`stops retrying on ${status} and says so`, async (t) => {
      let denied: unknown[] = []
      let { sources, client } = setup(t, { fetch: async () => new Response(null, { status }) })
      client.events.addEventListener('denied', (event) => denied.push((event as CustomEvent).detail))
      client.subscribe({ topic: 'a', target: 'a' })
      await sleep()
      refuse(sources[0]!)
      await sleep(30)
      assert.equal(client.status, 'closed')
      assert.deepEqual(denied, [{ status }])
    })
  }

  it('keeps retrying on any other answer', async (t) => {
    let { sources, client } = setup(t, { fetch: async () => new Response(null, { status: 503 }) })
    client.subscribe({ topic: 'a', target: 'a' })
    await sleep()
    refuse(sources[0]!)
    await sleep(30)
    assert.equal(sources.length, 2)
  })
})

describe('frequent replacements', () => {
  const patch = (mode: string, html: string) =>
    JSON.stringify({ topic: 'a', target: 'a', mode, html, timestamp: 0 })

  async function region(t: any) {
    let { sources, client } = setup(t)
    let applied: string[] = []
    let frame = { replace: async (html: unknown) => void applied.push(String(html)) }
    client.subscribe({ topic: 'a', target: 'a', frame: frame as any })
    await sleep()
    let n = 0
    let send = (html: string) => sources[0]!.emit('live-frame:patch', patch('replace', html), `e-${++n}`)
    return { applied, send }
  }

  it('applies the first at once and only the latest of those that follow closely', async (t) => {
    let { applied, send } = await region(t)
    send('1')
    await sleep()
    assert.deepEqual(applied, ['1'])
    for (let html of ['2', '3', '4']) {
      send(html)
      await sleep()
    }
    await sleep(80)
    assert.deepEqual(applied, ['1', '4'])
  })

  it('does not hold back one that comes after a pause', async (t) => {
    let { applied, send } = await region(t)
    send('1')
    await sleep(80)
    send('2')
    await sleep()
    assert.deepEqual(applied, ['1', '2'])
  })
})

describe('recovery spread', () => {
  it('waits a random part of recoveryJitterMs before reloading', async (t) => {
    let { sources, client } = setup(t, { recoveryJitterMs: 200, backoff: { random: () => 1 } })
    let reloads = 0
    let frame = { reload: async () => (reloads++, new AbortController().signal) }
    client.subscribe({ topic: 'a', target: 'a', recoveryFrame: frame as any })
    await sleep()
    sources[0]!.emit('live-frame:resync', '{"topic":"a","reason":"epoch_mismatch"}')
    await sleep(100)
    assert.equal(reloads, 0)
    await sleep(250)
    assert.equal(reloads, 1)
  })
})
