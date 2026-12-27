import * as assert from 'remix/assert'
import { html } from 'remix/html-template'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'
import { afterHello } from '../helpers/stream.ts'

async function firstEvent(broker: ReturnType<typeof createLiveFrameBroker>, lastEventId: string) {
  let reader = afterHello(broker.createStream({ topics: ['t'], lastEventId, retryMs: null }))
  let text = new TextDecoder().decode((await reader.read()).value)
  await reader.cancel()
  return text
}

describe('broker.cursor()', () => {
  it('lets the first connection receive what was published after the page was rendered', async (t) => {
    let broker = createLiveFrameBroker({ defaultHeartbeatMs: null })
    t.after(() => broker.close())
    await broker.publishHtml('t', 't', html`<li>already on the page</li>`)

    let cursor = await broker.cursor()
    await broker.publishHtml('t', 't', html`<li>published while connecting</li>`)

    let text = await firstEvent(broker, cursor!)
    assert.ok(text.includes('published while connecting'), text)
    assert.ok(!text.includes('already on the page'), text)
  })

  it('does not ask for a resync on a server that had not published anything yet', async (t) => {
    let broker = createLiveFrameBroker({ defaultHeartbeatMs: null })
    t.after(() => broker.close())
    let cursor = await broker.cursor()
    await broker.publishHtml('t', 't', html`<li>later</li>`)
    let text = await firstEvent(broker, cursor!)
    assert.ok(text.includes('later'), text)
    assert.ok(!text.includes('live-frame:resync'), text)
  })

  it('is null when the transport cannot replay', async (t) => {
    let broker = createLiveFrameBroker({ pubSub: createMemoryPubSub({ maxHistoryPerChannel: 0 }) })
    t.after(() => broker.close())
    assert.equal(await broker.cursor(), null)
  })
})
