import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { LiveFrameProvider, liveStatus } from '../../src/client/index.ts'
import type { LiveFrameClient } from '../../src/client/index.ts'

function fakeElement() {
  let attributes = new Map<string, string>()
  return {
    attributes,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  }
}

function mount() {
  let events = new EventTarget()
  let client = { status: 'connecting', events } as unknown as LiveFrameClient & { status: string }
  let frame = new EventTarget()
  let abort = new AbortController()
  let handle = Object.assign(new EventTarget(), {
    id: 'm1',
    element: 'el',
    frame,
    signal: abort.signal,
    context: { get: (provider: unknown) => (provider === LiveFrameProvider ? client : undefined) },
  })
  let descriptor = liveStatus()
  let render = descriptor.type(handle as any, 'p') as (...args: unknown[]) => unknown
  render(...descriptor.args)
  let element = fakeElement()
  handle.dispatchEvent(Object.assign(new Event('insert'), { node: element }))
  let to = (status: string) => {
    ;(client as any).status = status
    events.dispatchEvent(new CustomEvent('statuschange', { detail: status }))
  }
  return { element, events, frame, handle, to }
}

describe('liveStatus()', () => {
  it('marks its element with the state of the connection', () => {
    let { element, to } = mount()
    assert.equal(element.attributes.get('data-live-status'), 'connecting')
    to('open')
    assert.equal(element.attributes.get('data-live-status'), 'open')
    to('reconnecting')
    assert.equal(element.attributes.get('data-live-status'), 'reconnecting')
  })

  it('counts the topics that are not being served, until the next connection', () => {
    let { element, events, to } = mount()
    to('open')
    events.dispatchEvent(new CustomEvent('rejected', { detail: { topics: ['a', 'b'] } }))
    assert.equal(element.attributes.get('data-live-rejected'), '2')
    to('reconnecting')
    assert.equal(element.attributes.has('data-live-rejected'), false)
  })

  it('marks the element again after its frame is reloaded', async () => {
    let { element, frame, to } = mount()
    to('open')
    // The reload brings back the server's markup, without the attribute.
    element.attributes.clear()
    let reload = Object.assign(new Event('reloadStart'), {
      finished: Promise.resolve(new AbortController().signal),
    })
    frame.dispatchEvent(reload)
    await reload.finished
    assert.equal(element.attributes.get('data-live-status'), 'open')
  })

  it('stops watching when the element is removed', () => {
    let { element, handle, to } = mount()
    handle.dispatchEvent(new Event('remove'))
    to('open')
    assert.equal(element.attributes.get('data-live-status'), 'connecting')
  })
})
