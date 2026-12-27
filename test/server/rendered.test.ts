import * as assert from 'remix/assert'
import { html } from 'remix/html-template'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker } from '../../src/server/index.ts'
import { parsePatchPayload, serializePatchPayload } from '../../src/shared/index.ts'

describe('the rendered mark', () => {
  it('is set by publishRendered() only, and survives the wire', async (t) => {
    let broker = createLiveFrameBroker()
    t.after(() => broker.close())
    let patches = [
      await broker.publishRendered('t', 't', '<p>a</p>'),
      await broker.publishUnsafeHtml('t', 't', '<p>a</p>'),
      await broker.publishHtml('t', 't', html`<p>a</p>`),
    ]
    let received = patches.map((patch) => parsePatchPayload(serializePatchPayload(patch), patch.id)?.rendered)
    assert.deepEqual(received, [true, undefined, undefined])
  })

  it('is ignored on anything but a replacement', () => {
    let payload = { topic: 't', target: 't', mode: 'append', html: '', timestamp: 0, rendered: true }
    assert.equal(parsePatchPayload(JSON.stringify(payload), 'e-1')?.rendered, undefined)
  })
})
