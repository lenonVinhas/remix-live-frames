import * as assert from 'remix/assert'
import type { FrameHandle } from 'remix/component'
import { describe, it } from 'remix/test'

import { createLiveFrameClient } from '../../src/client/index.ts'
import { LIVE_FRAME_EVENTS, serializePatchPayload } from '../../src/shared/index.ts'

class FakeEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2

  readonly url: string
  readonly withCredentials: boolean
  readyState = FakeEventSource.CONNECTING
  closed = false

  onopen: ((this: EventSource, ev: Event) => unknown) | null = null
  onmessage: ((this: EventSource, ev: MessageEvent) => unknown) | null = null
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null

  constructor(url: string, init?: EventSourceInit) {
    super()
    this.url = url
    this.withCredentials = Boolean(init?.withCredentials)
  }

  emitOpen(): void {
    this.readyState = FakeEventSource.OPEN
    this.dispatchEvent(new Event('open'))
  }

  emitEvent(type: string, data: string, lastEventId = ''): void {
    let event = new MessageEvent(type, { data, lastEventId })
    this.dispatchEvent(event)
  }

  emitFatalError(): void {
    this.readyState = FakeEventSource.CLOSED
    this.dispatchEvent(new Event('error'))
  }

  close(): void {
    this.closed = true
    this.readyState = FakeEventSource.CLOSED
  }
}

function createFakeFrame(src = '/frame'): {
  frame: FrameHandle
  replaced: string[]
  reloads: number
} {
  let state = {
    replaced: [] as string[],
    reloads: 0,
  }
  let target = new EventTarget()
  let frame = Object.assign(target, {
    src,
    async replace(content: unknown) {
      state.replaced.push(String(content))
    },
    async reload() {
      state.reloads++
      return new AbortController().signal
    },
  }) as unknown as FrameHandle

  return {
    frame,
    get replaced() {
      return state.replaced
    },
    get reloads() {
      return state.reloads
    },
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('client/connection (multiplexing, backoff, Last-Event-ID, cleanup)', () => {
  it('multiplexes multiple frames across different topics onto a single EventSource', async () => {
    let created: FakeEventSource[] = []
    let client = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      sanitizeHtml: (html) => html,
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })

    let fMetrics = createFakeFrame('/metrics')
    let fOrders = createFakeFrame('/orders')
    let fAlerts = createFakeFrame('/alerts')

    let unsub1 = client.subscribe({ topic: 'metrics', target: 'metrics-box', frame: fMetrics.frame })
    let unsub2 = client.subscribe({ topic: 'orders', target: 'orders-box', frame: fOrders.frame })
    let unsub3 = client.subscribe({ topic: 'alerts', target: 'alerts-box', frame: fAlerts.frame })

    await flushMicrotasks()

    assert.equal(created.length, 1)
    let url = new URL(created[0]!.url)
    assert.deepEqual(url.searchParams.getAll('topic'), ['metrics', 'orders', 'alerts'])

    created[0]!.emitOpen()
    assert.equal(client.status, 'open')

    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({
        topic: 'orders',
        target: 'orders-box',
        mode: 'replace',
        html: '<p>Order #99</p>',
        timestamp: 123,
      }),
      'e1-7',
    )

    await flushMicrotasks()

    assert.equal(client.lastEventId, 'e1-7')
    assert.deepEqual(fOrders.replaced, ['<p>Order #99</p>'])
    assert.deepEqual(fMetrics.replaced, [])
    assert.deepEqual(fAlerts.replaced, [])

    // Unsubscribing one frame keeps connection open for others
    unsub2()
    await flushMicrotasks()
    assert.notEqual(client.status, 'closed')

    // Unsubscribing remaining frames closes the EventSource and clears lastEventId
    unsub1()
    unsub3()
    await flushMicrotasks()
    assert.equal(created.at(-1)!.closed, true)
    assert.equal(client.status, 'idle')
    assert.equal(client.lastEventId, null)

    // Re-subscribing after idle does not send stale lastEventId
    let unsubNew = client.subscribe({ topic: 'metrics', target: 'metrics-box', frame: fMetrics.frame })
    await flushMicrotasks()
    assert.equal(new URL(created.at(-1)!.url).searchParams.get('lastEventId'), null)
    unsubNew()
    await flushMicrotasks()
  })

  it('reconnects with exponential backoff + jitter and propagates lastEventId after fatal error', async (t) => {
    let timers = t.useFakeTimers()
    let created: FakeEventSource[] = []

    let client = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      backoff: { baseDelayMs: 1_000, maxDelayMs: 10_000, factor: 2, jitterRatio: 0 },
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })

    let f = createFakeFrame('/feed')
    let ac = new AbortController()
    client.subscribe({ topic: 'feed', target: 'feed-frame', frame: f.frame, signal: ac.signal })
    await flushMicrotasks()

    assert.equal(created.length, 1)
    created[0]!.emitOpen()
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({
        topic: 'feed',
        target: 'feed-frame',
        mode: 'replace',
        html: '<p>v1</p>',
        timestamp: 1,
      }),
      'e1-42',
    )

    // Trigger fatal close -> schedules 1st retry at 1000ms
    created[0]!.emitFatalError()
    assert.equal(client.status, 'reconnecting')

    timers.advance(999)
    assert.equal(created.length, 1)

    timers.advance(1)
    assert.equal(created.length, 2)
    let retryUrl = new URL(created[1]!.url)
    assert.equal(retryUrl.searchParams.get('lastEventId'), 'e1-42')

    // Second consecutive failure -> schedules 2nd retry at 2000ms
    created[1]!.emitFatalError()
    timers.advance(1_999)
    assert.equal(created.length, 2)
    timers.advance(1)
    assert.equal(created.length, 3)

    // Aborting subscriber cleans up connection and cancels timers
    ac.abort()
    await flushMicrotasks()
    assert.equal(created[2]!.closed, true)
    timers.advance(30_000)
    assert.equal(created.length, 3)
  })

  it('calls onResync, or else reloads the frame, on live-frame:resync events', async () => {
    let created: FakeEventSource[] = []
    let client = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })

    let f1 = createFakeFrame('/a')
    let f2 = createFakeFrame('/b')
    let resyncCount = 0

    client.subscribe({
      topic: 'room:1',
      target: 'a',
      frame: f1.frame,
      onResync() {
        resyncCount++
      },
    })
    client.subscribe({ topic: 'room:2', target: 'b', frame: f2.frame })
    await flushMicrotasks()

    created[0]!.emitOpen()
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.resync,
      JSON.stringify({ topic: 'room:1', reason: 'history_expired' }),
      'e2-1',
    )
    await flushMicrotasks()

    // onResync replaces the automatic reload.
    assert.equal(f1.reloads, 0)
    assert.equal(resyncCount, 1)
    assert.equal(f2.reloads, 0)

    client.close()
  })

  it('enforces maxRetries permanently, resets backoff on open, isolates sync throws, and never regresses lastEventId', async (t) => {
    let timers = t.useFakeTimers()
    let created: FakeEventSource[] = []
    let errors: unknown[] = []

    let client = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      maxRetries: 2,
      backoff: { baseDelayMs: 500, maxDelayMs: 5_000, factor: 2, jitterRatio: 0 },
      onError: (err) => errors.push(err),
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })

    let delivered: string[] = []
    let removedSignals = 0
    let spySignal = {
      aborted: false,
      addEventListener() {},
      removeEventListener(type: string) {
        if (type === 'abort') removedSignals++
      },
    } as unknown as AbortSignal

    client.subscribe({
      topic: 'chat',
      target: 'list',
      signal: spySignal,
      onPatch() {
        throw new Error('sync subscriber boom')
      },
    })
    client.subscribe({
      topic: 'chat',
      target: 'list',
      onPatch(patch) {
        delivered.push(patch.id)
      },
    })
    await flushMicrotasks()

    created[0]!.emitOpen()
    // Out-of-order ID must not regress lastEventId, and sync throw must not block 2nd subscriber
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'chat', target: 'list', mode: 'append', html: '<li>5</li>', timestamp: 5 }),
      'e1-5',
    )
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'chat', target: 'list', mode: 'append', html: '<li>3</li>', timestamp: 3 }),
      'e1-3',
    )
    await flushMicrotasks()

    assert.equal(client.lastEventId, 'e1-5')
    assert.deepEqual(delivered, ['e1-5', 'e1-3'])
    assert.ok(errors.length >= 2)

    // 1st failure -> reconnect after 500ms, then open resets backoff
    created[0]!.emitFatalError()
    timers.advance(500)
    assert.equal(created.length, 2)
    created[1]!.emitOpen()

    // After open, next failure retries at baseDelayMs (500ms), not 1000ms
    created[1]!.emitFatalError()
    timers.advance(499)
    assert.equal(created.length, 2)
    timers.advance(1)
    assert.equal(created.length, 3)

    // 2nd consecutive failure -> retry #2 at 1000ms
    created[2]!.emitFatalError()
    timers.advance(1_000)
    assert.equal(created.length, 4)

    // 3rd consecutive failure exceeds maxRetries=2 -> permanently closed and tears down AbortSignal listeners
    created[3]!.emitFatalError()
    assert.equal(client.status, 'closed')
    assert.equal(removedSignals, 1)
    timers.advance(30_000)
    assert.equal(created.length, 4)

    // Subsequent subscribe must not reopen a permanently closed client
    client.subscribe({ topic: 'other', target: 'x', onPatch() {} })
    await flushMicrotasks()
    assert.equal(created.length, 4)
    assert.equal(client.lastEventId, null)
  })

  it('ignores malformed event IDs/payloads, trims padded IDs, supports epoch transitions, handles buildStreamUrl/createEventSource errors, and suppresses queued microtasks on teardown', async (t) => {
    let timers = t.useFakeTimers()
    let created: FakeEventSource[] = []
    let errors: Array<{ err: unknown; status: string }> = []
    let calls = 0

    let client = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      maxRetries: Number.NaN,
      backoff: { baseDelayMs: 200, maxDelayMs: 2_000, factor: 2, jitterRatio: 0 },
      onError(err) {
        errors.push({ err, status: client.status })
      },
      eventSourceFactory: (url, init) => {
        calls++
        if (calls === 1) {
          throw new Error('constructor boom')
        }
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })

    let resynced: string[] = []
    let receivedPatches: string[] = []
    client.subscribe({
      topic: 'room:1',
      target: 'a',
      onResync() {
        throw new Error('resync sync throw')
      },
    })
    let unsubB = client.subscribe({
      topic: 'room:1',
      target: 'b',
      onPatch(p) {
        receivedPatches.push(p.id)
      },
      onResync(payload) {
        resynced.push(payload.topic)
      },
    })
    await flushMicrotasks()

    assert.equal(client.status, 'reconnecting')
    assert.equal(errors.length, 1)
    assert.equal(errors[0]?.status, 'reconnecting')

    timers.advance(200)
    assert.equal(created.length, 1)
    created[0]!.emitOpen()
    assert.equal(client.status, 'open')

    // Valid event sets cursor to e1-5; malformed payload with e1-99 must NOT advance cursor
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'room:1', target: 'a', mode: 'replace', html: 'ok', timestamp: 1 }),
      'e1-5',
    )
    created[0]!.emitEvent(LIVE_FRAME_EVENTS.patch, '{bad-json', 'e1-99')
    // Valid payloads carrying whitespace or non-epoch-seq IDs must NOT overwrite structured cursor
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'room:1', target: 'a', mode: 'replace', html: 'ok2', timestamp: 2 }),
      '   ',
    )
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.resync,
      JSON.stringify({ topic: 'room:1', reason: 'history_expired' }),
      'bad-id',
    )
    // Older same-epoch resync ID must not regress cursor, and throwing first subscriber must not block second
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.resync,
      JSON.stringify({ topic: 'room:1', reason: 'history_expired' }),
      'e1-2',
    )
    await flushMicrotasks()

    assert.equal(client.lastEventId, 'e1-5')
    assert.deepEqual(resynced, ['room:1', 'room:1'])

    // Padded valid ID trims cleanly on both client.lastEventId and delivered patch.id; new epoch advances cursor
    receivedPatches.length = 0
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'room:1', target: 'b', mode: 'replace', html: 'ok3', timestamp: 3 }),
      '  e1-6  ',
    )
    await flushMicrotasks()
    assert.equal(client.lastEventId, 'e1-6')
    assert.deepEqual(receivedPatches, ['e1-6'])

    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'room:1', target: 'a', mode: 'replace', html: 'ok4', timestamp: 4 }),
      'e2-1',
    )
    await flushMicrotasks()
    assert.equal(client.lastEventId, 'e2-1')

    // Synchronous unsubscribe AND client.close() suppress queued patch/resync microtasks before flush
    receivedPatches.length = 0
    resynced.length = 0
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'room:1', target: 'b', mode: 'replace', html: 'late', timestamp: 5 }),
      'e2-2',
    )
    created[0]!.emitEvent(
      LIVE_FRAME_EVENTS.resync,
      JSON.stringify({ topic: 'room:1', reason: 'history_expired' }),
      'e2-3',
    )
    unsubB()
    await flushMicrotasks()
    assert.deepEqual(receivedPatches, [])
    assert.deepEqual(resynced, [])

    let c2Delivered = 0
    let closeRaceClient = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })
    closeRaceClient.subscribe({
      topic: 'r',
      target: 't',
      onPatch() {
        c2Delivered++
      },
    })
    await flushMicrotasks()
    let c2Es = created.at(-1)!
    c2Es.emitOpen()
    c2Es.emitEvent(
      LIVE_FRAME_EVENTS.patch,
      serializePatchPayload({ topic: 'r', target: 't', mode: 'replace', html: 'x', timestamp: 1 }),
      'e1-1',
    )
    closeRaceClient.close()
    await flushMicrotasks()
    assert.equal(c2Delivered, 0)

    client.close()
    assert.equal(client.lastEventId, null)

    // Invalid endpointUrl and non-HTTP(S) schemes fail permanently; throwing onError still emits 'error' event
    for (let badUrl of ['http://[::1', 'javascript:alert(1)']) {
      let emittedEvents = 0
      let badClient = createLiveFrameClient({
        endpointUrl: badUrl,
        onError() {
          throw new Error('user onError hook failed')
        },
      })
      badClient.events.addEventListener('error', () => {
        emittedEvents++
      })
      badClient.subscribe({ topic: 't', target: 'f', onPatch() {} })
      await flushMicrotasks()
      assert.equal(badClient.status, 'closed')
      assert.equal(emittedEvents, 1)
    }

    // maxRetries: -Infinity normalizes to Infinity (continues retrying rather than closing at 0)
    let negInfClient = createLiveFrameClient({
      endpointUrl: 'https://example.com/_live/frames',
      maxRetries: Number.NEGATIVE_INFINITY,
      backoff: { baseDelayMs: 50, maxDelayMs: 50, factor: 1, jitterRatio: 0 },
      eventSourceFactory: (url, init) => {
        let es = new FakeEventSource(url, init)
        created.push(es)
        return es as unknown as EventSource
      },
    })
    negInfClient.subscribe({ topic: 't', target: 'f', onPatch() {} })
    await flushMicrotasks()
    created.at(-1)!.emitFatalError()
    assert.equal(negInfClient.status, 'reconnecting')
    negInfClient.close()
  })
})
