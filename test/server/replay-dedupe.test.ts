import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFramePubSub } from '../../src/server/index.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('external transports', () => {
  // Over a network the history can hold a patch before its live delivery arrives.
  it('does not send a replayed patch again when its live delivery arrives late', async (t) => {
    let memory = createMemoryPubSub({ epoch: 'e' })
    let late: LiveFramePubSub = {
      publish: (topic, patch) => memory.publish(topic, patch),
      async replaySince(topic, id) {
        await sleep(10)
        return memory.replaySince!(topic, id)
      },
      subscribe: (topic, listener, signal) =>
        memory.subscribe(topic, (patch) => void setTimeout(() => listener(patch), 30), signal),
    }
    let broker = createLiveFrameBroker({ pubSub: late, defaultRetryMs: null })
    t.after(() => broker.close())
    await broker.publishUnsafeHtml('t', 'x', 'seen')
    let reader = broker.createStream({ topics: ['t'], lastEventId: 'e-1' }).getReader()
    let text = ''
    void (async () => {
      let decoder = new TextDecoder()
      while (true) {
        let { done, value } = await reader.read()
        if (done) break
        text += decoder.decode(value)
      }
    })()
    // Subscribed, history not read yet: the patch is in the replay and also on its way.
    await broker.publishUnsafeHtml('t', 'x', 'in-flight')
    await sleep(100)

    assert.equal(text.split('"html":"in-flight"').length - 1, 1, text)
    await reader.cancel()
  })
})
