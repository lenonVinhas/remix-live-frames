import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker } from '../../src/server/index.ts'
import { LIVE_FRAME_PROTOCOL_VERSION } from '../../src/shared/index.ts'

async function readChunks(stream: ReadableStream<Uint8Array>, count: number): Promise<string> {
  let reader = stream.getReader()
  let text = ''
  for (let n = 0; n < count; n++) text += new TextDecoder().decode((await reader.read()).value)
  await reader.cancel()
  return text
}

describe('stream greeting and heartbeat', () => {
  it('says which protocol it speaks and how often it beats, before anything else', async (t) => {
    let broker = createLiveFrameBroker({ defaultRetryMs: null, defaultHeartbeatMs: 1234 })
    t.after(() => broker.close())
    let text = await readChunks(broker.createStream({ topics: ['t'] }), 1)
    assert.equal(
      text.replace(/^id: \S+\n/, ''),
      `event: live-frame:hello\ndata: {"protocol":${LIVE_FRAME_PROTOCOL_VERSION},"heartbeatMs":1234}\n\n`,
    )
  })

  // A comment would be invisible to the page, which could not tell a quiet stream from a dead one.
  it('sends the heartbeat as an event that a page can see, without an id', async (t) => {
    let broker = createLiveFrameBroker({ defaultRetryMs: null, defaultHeartbeatMs: 10 })
    t.after(() => broker.close())
    let text = await readChunks(broker.createStream({ topics: ['t'] }), 2)
    assert.ok(/\nevent: live-frame:heartbeat\ndata: \d+\n\n$/.test(text), JSON.stringify(text))
  })
})
