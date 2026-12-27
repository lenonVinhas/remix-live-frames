import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { fakeEventSources } from '../helpers/event-source.ts'

const flush = () => new Promise((resolve) => setImmediate(resolve))
const params = (url: string) => new URL(url).searchParams

function setup(initialEventId: string | null) {
  let { sources, factory } = fakeEventSources()
  let client = createLiveFrameClient({
    endpointUrl: 'http://localhost/_live',
    eventSourceFactory: factory,
    initialEventId,
    backoff: { baseDelayMs: 1, maxDelayMs: 1 },
  })
  return { sources, client }
}

describe('client initialEventId', () => {
  it('asks the first connection to replay every topic from the render position', async () => {
    let { sources, client } = setup('e1-5')
    client.subscribe({ topic: 'a', target: 'a' })
    client.subscribe({ topic: 'b', target: 'b' })
    await flush()
    assert.equal(params(sources[0]!.url).get('lastEventId'), 'e1-5')
    assert.deepEqual(params(sources[0]!.url).getAll('skipReplay'), [])
    client.close()
  })

  it('still replays when the first attempt never opened', async () => {
    let { sources, client } = setup('e1-5')
    client.subscribe({ topic: 'a', target: 'a' })
    await flush()
    sources[0]!.close()
    sources[0]!.emit('error')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(sources.length, 2)
    assert.equal(params(sources[1]!.url).get('lastEventId'), 'e1-5')
    assert.deepEqual(params(sources[1]!.url).getAll('skipReplay'), [])
    client.close()
  })

  it('gives no history to a topic added after the connection opened', async () => {
    let { sources, client } = setup('e1-5')
    client.subscribe({ topic: 'a', target: 'a' })
    await flush()
    sources[0]!.emit('open')
    client.subscribe({ topic: 'b', target: 'b' })
    await flush()
    assert.deepEqual(params(sources[1]!.url).getAll('skipReplay'), ['b'])
    client.close()
  })

  it('ignores a value that is not an event id', async () => {
    let { sources, client } = setup('nonsense')
    client.subscribe({ topic: 'a', target: 'a' })
    await flush()
    assert.equal(params(sources[0]!.url).get('lastEventId'), null)
    client.close()
  })
})
