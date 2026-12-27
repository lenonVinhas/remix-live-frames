import * as assert from 'remix/assert'
import type { FrameHandle } from 'remix/component'
import { describe, it } from 'remix/test'

import {
  LiveFrameProvider,
  connectLiveFrame,
  liveFrame,
  type LiveFrameClient,
  type LiveFrameSubscription,
} from '../../src/client/index.ts'

function createSpyClient() {
  let subs: LiveFrameSubscription[] = []
  let unsubCalls = 0

  let client: LiveFrameClient = {
    status: 'idle',
    lastEventId: null,
    events: new EventTarget(),
    subscribe(sub) {
      subs.push(sub)
      return () => {
        unsubCalls++
      }
    },
    close() {},
  }

  return {
    client,
    subs,
    get unsubCalls() {
      return unsubCalls
    },
  }
}

describe('client/mixin & LiveFrameProvider & connectLiveFrame', () => {
  it('connectLiveFrame forwards subscription options and returns unsubscribe', () => {
    let spy = createSpyClient()
    let frame = { src: '/test' } as unknown as FrameHandle
    let ac = new AbortController()

    let unsub = connectLiveFrame({
      client: spy.client,
      topic: 'orders',
      target: 'orders-frame',
      frame,
      signal: ac.signal,
    })

    assert.equal(spy.subs.length, 1)
    assert.equal(spy.subs[0]?.topic, 'orders')
    assert.equal(spy.subs[0]?.target, 'orders-frame')
    assert.equal(spy.subs[0]?.frame, frame)
    assert.equal(spy.subs[0]?.signal, ac.signal)

    unsub()
    assert.equal(spy.unsubCalls, 1)
  })

  it('LiveFrameProvider stores client in Remix context and renders children', () => {
    let spy = createSpyClient()
    let stored: unknown
    let child = 'hello-child'

    let renderFn = LiveFrameProvider({
      props: { client: spy.client, children: child },
      context: {
        set(val: LiveFrameClient) {
          stored = val
        },
        get() {
          return stored
        },
      },
    } as any)

    assert.equal(stored, spy.client)
    assert.equal(renderFn(), child)
  })

  it('liveFrame() resolves client from context, handles insert/remove, targetFrame, and re-subscribes on client or callback changes', () => {
    let spy1 = createSpyClient()
    let spy2 = createSpyClient()
    let fakeFrame = { src: '/frame' } as unknown as FrameHandle
    let fakeNode = {} as HTMLElement
    let ac = new AbortController()

    let handleTarget = new EventTarget()
    let contextClient: LiveFrameClient | undefined = spy1.client
    let mockHandle = Object.assign(handleTarget, {
      id: 'm1',
      element: 'el',
      frame: fakeFrame,
      signal: ac.signal,
      context: {
        get(provider: unknown) {
          return provider === LiveFrameProvider ? contextClient : undefined
        },
      },
    })

    let onPatch1 = () => {}
    let onPatch2 = () => {}
    let onResync1 = () => {}
    let onResync2 = () => {}

    let descriptor = liveFrame({
      topic: 'chat',
      target: 'list',
      targetFrame: 'self',
      onPatch: onPatch1,
      onResync: onResync1,
    })
    let runRender = descriptor.type(mockHandle as any, 'ul') as (opts: any) => unknown

    runRender(descriptor.args[0])
    assert.equal(spy1.subs.length, 0)

    // insert triggers initial subscription
    let insertEv = Object.assign(new Event('insert'), { node: fakeNode })
    handleTarget.dispatchEvent(insertEv)
    assert.equal(spy1.subs.length, 1)
    assert.equal(spy1.subs[0]?.element, fakeNode)
    assert.equal(spy1.subs[0]?.frame, fakeFrame)
    assert.equal(spy1.subs[0]?.onPatch, onPatch1)
    assert.equal(spy1.subs[0]?.onResync, onResync1)

    // Re-render with identical options does not re-subscribe
    runRender({ topic: 'chat', target: 'list', targetFrame: 'self', onPatch: onPatch1, onResync: onResync1 })
    assert.equal(spy1.subs.length, 1)

    // Re-render with updated onPatch re-subscribes cleanly
    runRender({ topic: 'chat', target: 'list', targetFrame: 'self', onPatch: onPatch2, onResync: onResync1 })
    assert.equal(spy1.unsubCalls, 1)
    assert.equal(spy1.subs.length, 2)
    assert.equal(spy1.subs[1]?.onPatch, onPatch2)

    // Re-render with updated onResync re-subscribes cleanly
    runRender({ topic: 'chat', target: 'list', targetFrame: 'self', onPatch: onPatch2, onResync: onResync2 })
    assert.equal(spy1.unsubCalls, 2)
    assert.equal(spy1.subs.length, 3)
    assert.equal(spy1.subs[2]?.onResync, onResync2)

    // Re-render with a different client switches subscription cleanly
    runRender({ topic: 'chat', target: 'list', client: spy2.client, onPatch: onPatch2, onResync: onResync2 })
    assert.equal(spy1.unsubCalls, 3)
    assert.equal(spy2.subs.length, 1)
    assert.equal(spy2.subs[0]?.frame, undefined)

    // Missing client disconnects active subscription before throwing
    contextClient = undefined
    assert.throws(() => {
      runRender({ topic: 'chat', target: 'list' })
    }, /LiveFrameClient/)
    assert.equal(spy2.unsubCalls, 1)

    // remove is safe after disconnect
    handleTarget.dispatchEvent(new Event('remove'))
    assert.equal(spy2.unsubCalls, 1)
  })

  it('does not record stale tracking metadata when client.subscribe() throws', () => {
    let attempts = 0
    let flakyClient: LiveFrameClient = {
      status: 'idle',
      lastEventId: null,
      events: new EventTarget(),
      subscribe() {
        attempts++
        if (attempts === 2) {
          throw new Error('transient subscribe failure')
        }
        return () => {}
      },
      close() {},
    }

    let handleTarget = new EventTarget()
    let mockHandle = Object.assign(handleTarget, {
      id: 'm2',
      element: 'el',
      frame: { src: '/f' } as unknown as FrameHandle,
      signal: new AbortController().signal,
      context: { get: () => flakyClient },
    })

    let descriptor = liveFrame({ topic: 'chat', target: 'init' })
    let runRender = descriptor.type(mockHandle as any, 'ul') as (opts: any) => unknown
    runRender(descriptor.args[0])
    handleTarget.dispatchEvent(Object.assign(new Event('insert'), { node: {} as HTMLElement }))

    // Re-render with updated options where subscribe() throws on this attempt
    assert.throws(() => {
      runRender({ topic: 'chat', target: 'list' })
    }, /transient subscribe failure/)

    // Re-rendering with identical options must retry subscribe() rather than short-circuiting
    runRender({ topic: 'chat', target: 'list' })
    assert.equal(attempts, 3)
  })
})
