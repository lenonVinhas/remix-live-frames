import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { LIVE_FRAME_EVENTS } from '../../src/shared/index.ts'

class Source extends EventTarget {
  readyState = 0
  url: string
  constructor(url: string) {
    super()
    this.url = url
  }
  close() {
    this.readyState = 2
  }
}

describe('client resume', () => {
  it('skips replay for new topics and does not let a native retry keep skipping', async (t) => {
    let timers = t.useFakeTimers()
    let sources: Source[] = []
    let client = createLiveFrameClient({
      endpointUrl: '/_live/frames',
      backoff: { baseDelayMs: 10, jitterRatio: 0 },
      eventSourceFactory: (url) => sources[sources.push(new Source(url)) - 1] as unknown as EventSource,
    })
    t.after(() => client.close())
    let flush = () => new Promise<void>((resolve) => queueMicrotask(resolve))
    let skipped = (source: Source) => new URL(source.url).searchParams.getAll('skipReplay')

    client.subscribe({ topic: 'a', target: 'x', onPatch() {} })
    await flush()
    sources[0]!.dispatchEvent(new Event('open'))
    sources[0]!.dispatchEvent(new MessageEvent(LIVE_FRAME_EVENTS.cursor, { lastEventId: 'e-4' }))
    assert.equal(client.lastEventId, 'e-4')

    client.subscribe({ topic: 'b', target: 'x', onPatch() {} })
    await flush()
    assert.deepEqual(skipped(sources[1]!), ['b'])

    sources[1]!.dispatchEvent(new Event('open'))
    sources[1]!.dispatchEvent(new Event('error'))
    timers.advance(10)
    assert.equal(sources.length, 3)
    assert.deepEqual(skipped(sources[2]!), [])
  })
})
