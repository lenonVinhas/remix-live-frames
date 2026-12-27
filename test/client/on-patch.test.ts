import * as assert from 'remix/assert'
import type { FrameHandle } from 'remix/component'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { LIVE_FRAME_EVENTS, serializePatchPayload } from '../../src/shared/index.ts'

describe('client onPatch', () => {
  it('applies the patch first and then calls onPatch', async (t) => {
    let source = Object.assign(new EventTarget(), { readyState: 0, close() {} })
    let client = createLiveFrameClient({
      endpointUrl: '/_live/frames',
      trustScripts: true,
      eventSourceFactory: () => source as unknown as EventSource,
    })
    t.after(() => client.close())

    let calls: string[] = []
    let frame = {
      async replace(content: unknown) {
        calls.push(`replace ${String(content)}`)
      },
      async reload() {},
    } as unknown as FrameHandle
    client.subscribe({ topic: 'a', target: 'x', frame, onPatch: () => void calls.push('onPatch') })
    await Promise.resolve()

    let payload = serializePatchPayload({ topic: 'a', target: 'x', mode: 'replace', html: '<b>1</b>', timestamp: 1 })
    source.dispatchEvent(new MessageEvent(LIVE_FRAME_EVENTS.patch, { data: payload, lastEventId: 'e-1' }))
    await new Promise((resolve) => setTimeout(resolve, 10))

    assert.deepEqual(calls, ['replace <b>1</b>', 'onPatch'])
  })
})
