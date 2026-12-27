import { Frame, clientEntry, css, on } from 'remix/component'
import type { Handle } from 'remix/component'

import {
  LiveFrameProvider,
  connectLiveFrame,
  createLiveFrameClient,
  liveFrame,
  liveStatus,
} from '../../../src/client/index.ts'
import type { LiveFrameClient } from '../../../src/client/index.ts'

function useClient(handle: Handle<any>): LiveFrameClient {
  let client = createLiveFrameClient({
    endpointUrl: '/_live/frames',
    backoff: { baseDelayMs: 60, maxDelayMs: 60, jitterRatio: 0 },
    recoveryJitterMs: 100,
  })
  handle.signal.addEventListener('abort', () => client.close(), { once: true })
  return client
}

const live = (client: LiveFrameClient, topic: string, target = topic) =>
  liveFrame({ client, topic, target })

export const Chat = clientEntry(import.meta.url, function Chat(handle: Handle<{ items: string[] }>) {
  let client = useClient(handle)
  return () => (
    <section data-ready>
      <ul id="log" mix={live(client, 'chat')}>
        {handle.props.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <form
        mix={on('submit', async (event) => {
          event.preventDefault()
          let form = event.currentTarget
          await fetch('/messages', { method: 'POST', body: new FormData(form) })
          form.reset()
        })}
      >
        <input id="text" name="text" />
        <button id="send">send</button>
      </form>
    </section>
  )
})

export const Widgets = clientEntry(import.meta.url, function Widgets(handle: Handle) {
  let client = useClient(handle)
  return () => (
    <LiveFrameProvider client={client}>
      <section data-ready>
        <span id="badge" mix={liveFrame({ topic: 'user', target: 'badge' })}>0</span>
        <ul id="notices" mix={liveFrame({ topic: 'user', target: 'notices' })}></ul>
        <output id="counter" mix={liveFrame({ topic: 'counter', target: 'counter' })}>0</output>
        <table>
          <tbody id="rows" mix={liveFrame({ topic: 'orders', target: 'rows' })}></tbody>
        </table>
        <div id="progress" mix={liveFrame({ topic: 'job', target: 'progress' })}></div>
        <div id="status" mix={liveFrame({ topic: 'order', target: 'status' })}></div>
        <ul id="presence" mix={liveFrame({ topic: 'presence', target: 'presence' })}></ul>
        <ul id="styled" mix={liveFrame({ topic: 'styled', target: 'styled' })}></ul>
        <div id="island" mix={liveFrame({ topic: 'island', target: 'island' })}></div>
        <input id="draft" />
        <input id="beside" />
      </section>
    </LiveFrameProvider>
  )
})

export const Island = clientEntry(import.meta.url, function Island(handle: Handle) {
  let clicks = 0
  return () => (
    <button
      id="island-button"
      type="button"
      mix={on('click', () => {
        clicks++
        handle.update()
      })}
    >
      clicks:{clicks}
    </button>
  )
})

export const InnerList = clientEntry(import.meta.url, function InnerList(handle: Handle<{ items: string[] }>) {
  let client = useClient(handle)
  return () => (
    <section data-ready>
      <button id="reload-inner" type="button" mix={on('click', () => void handle.frame.reload())}>
        inner
      </button>
      <ul id="inner" mix={live(client, 'nested')}>
        {handle.props.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  )
})

export const Outer = clientEntry(import.meta.url, function Outer(handle: Handle) {
  return () => (
    <div>
      <button id="reload-outer" type="button" mix={on('click', () => void handle.frame.reload())}>
        outer
      </button>
      <Frame src="/f/inner" />
    </div>
  )
})

/** A panel whose whole content is replaced by patches, subscribed from inside the frame. */
export const SelfPanel = clientEntry(import.meta.url, function SelfPanel(handle: Handle) {
  let client = useClient(handle)
  return () => (
    <div data-ready id="self" mix={liveFrame({ client, topic: 'self', target: 'self' })}>
      initial
    </div>
  )
})

/** Subscribes a named frame from outside it, with `connectLiveFrame`. */
export const Connector = clientEntry(import.meta.url, function Connector(handle: Handle) {
  let client = useClient(handle)
  handle.queueTask(() => {
    let frame = handle.frames.get('target')
    if (frame) connectLiveFrame({ client, topic: 'connected', target: 'panel', frame, signal: handle.signal })
  })
  return () => <span data-ready>connector</span>
})

export const Single = clientEntry(
  import.meta.url,
  function Single(handle: Handle<{ topic: string }>) {
    let client = useClient(handle)
    return () => (
      <ul data-ready id={handle.props.topic} mix={live(client, handle.props.topic)}></ul>
    )
  },
)

export const Styled = (_handle: Handle) => () => (
  <li class="styled" mix={css({ color: 'rgb(1, 2, 3)' })}>
    styled
  </li>
)

/** A list whose client was told where the stream was when the page was rendered. */
export const Resumed = clientEntry(import.meta.url, function Resumed(handle: Handle<{ cursor: string | null }>) {
  let client = createLiveFrameClient({ endpointUrl: '/_live/frames', initialEventId: handle.props.cursor })
  handle.signal.addEventListener('abort', () => client.close(), { once: true })
  return () => <ul data-ready id="resumed" mix={live(client, 'resumed')}></ul>
})

/** A list and an indicator of the connection, inside a frame. */
export const Indicator = clientEntry(import.meta.url, function Indicator(handle: Handle) {
  let client = useClient(handle)
  return () => (
    <div data-ready>
      <p id="status" role="status" mix={liveStatus({ client })}>
        connection
      </p>
      <ul id="indicator" mix={live(client, 'indicator')}></ul>
      <button id="reload-status" type="button" mix={on('click', () => void handle.frame.reload())}>
        reload
      </button>
    </div>
  )
})

/** A list inside a frame, which the client reloads by itself after a resync. */
export const Durable = clientEntry(import.meta.url, function Durable(handle: Handle<{ items: string[] }>) {
  let client = useClient(handle)
  client.events.addEventListener('resync', () => {
    ;(globalThis as any).__resyncs = ((globalThis as any).__resyncs ?? 0) + 1
  })
  return () => (
    <ul
      data-ready
      id="durable"
      mix={liveFrame({ client, topic: 'durable', target: 'durable' })}
    >
      {handle.props.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
})

export const Guarded = clientEntry(import.meta.url, function Guarded(handle: Handle<{ maxRetries: number | null }>) {
  let client = createLiveFrameClient({
    endpointUrl: '/_live/frames',
    maxRetries: handle.props.maxRetries ?? undefined,
    backoff: { baseDelayMs: 50, maxDelayMs: 200, jitterRatio: 0 },
  })
  client.events.addEventListener('statuschange', () => {
    document.body.dataset.status = client.status
  })
  handle.signal.addEventListener('abort', () => client.close(), { once: true })
  return () => <ul data-ready id="guarded" mix={live(client, 'guarded')}></ul>
})

export const Toggler = clientEntry(import.meta.url, function Toggler(handle: Handle) {
  let client = useClient(handle)
  let visible = true
  return () => (
    <section data-ready>
      <button
        id="toggle"
        type="button"
        mix={on('click', () => {
          visible = !visible
          handle.update()
        })}
      >
        toggle
      </button>
      {visible ? <ul id="toggled" mix={live(client, 'toggled')}></ul> : null}
    </section>
  )
})

/** Subscribes the frame `slot` from outside, to receive components rendered by the server. */
export const ComponentSlot = clientEntry(import.meta.url, function ComponentSlot(handle: Handle) {
  let client = useClient(handle)
  handle.queueTask(() => {
    let frame = handle.frames.get('slot')
    if (frame) connectLiveFrame({ client, topic: 'slot', target: 'slot', frame, signal: handle.signal })
  })
  return () => <span data-ready>slot</span>
})
