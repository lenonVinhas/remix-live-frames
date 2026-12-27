import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

describe('a transport without replay', () => {
  it('tells a returning client to refresh, instead of losing messages quietly', async (t) => {
    let { replaySince: _, currentEventId: __, ...pubSub } = createMemoryPubSub()
    let broker = createLiveFrameBroker({ pubSub, defaultHeartbeatMs: null, defaultRetryMs: null })
    t.after(() => broker.close())
    let reader = afterHello(broker.createStream({ topics: ['a'], lastEventId: 'e-1' }))
    let text = new TextDecoder().decode((await reader.read()).value)
    assert.match(text, /event: live-frame:resync\n/)
    assert.match(text, /"reason":"history_expired"/)
  })
})

describe('a connection without a resume point', () => {
  it('is given one, so that dropping before the first patch loses nothing', async (t) => {
    let broker = createLiveFrameBroker({ defaultHeartbeatMs: null, defaultRetryMs: null })
    t.after(() => broker.close())
    let reader = broker.createStream({ topics: ['a'] }).getReader()
    let text = new TextDecoder().decode((await reader.read()).value)
    let id = text.match(/^id: (.+)\nevent: live-frame:hello\n/)?.[1]
    assert.ok(id, text)
    await broker.publishUnsafeHtml('a', 'a', 'while-away')
    let again = afterHello(broker.createStream({ topics: ['a'], lastEventId: id }))
    assert.match(new TextDecoder().decode((await again.read()).value), /while-away/)
  })
})
