import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { LIVE_FRAME_PROTOCOL_VERSION } from '../../src/shared/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const flush = () => new Promise((resolve) => setImmediate(resolve))

async function connected() {
  let { sources, factory } = fakeEventSources()
  let errors: unknown[] = []
  let incompatible: unknown[] = []
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    onError: (error) => errors.push(error),
  })
  client.events.addEventListener('incompatible', (event) => incompatible.push((event as CustomEvent).detail))
  client.subscribe({ topic: 't', target: 't' })
  await flush()
  sources[0]!.emit('open')
  return { client, source: sources[0]!, errors, incompatible }
}

describe('protocol version', () => {
  it('keeps going with a server that speaks the same protocol', async () => {
    let { client, source, incompatible } = await connected()
    source.emit('live-frame:hello', `{"protocol":${LIVE_FRAME_PROTOCOL_VERSION},"heartbeatMs":8000}`)
    assert.equal(client.status, 'open')
    assert.equal(incompatible.length, 0)
    client.close()
  })

  it('closes and says so when the server speaks another protocol', async () => {
    let { client, source, errors, incompatible } = await connected()
    source.emit('live-frame:hello', '{"protocol":99}')
    assert.equal(client.status, 'closed')
    assert.equal(source.closed, true)
    assert.deepEqual(incompatible, [{ client: LIVE_FRAME_PROTOCOL_VERSION, server: 99 }])
    assert.equal(errors.length, 1)
  })
})
