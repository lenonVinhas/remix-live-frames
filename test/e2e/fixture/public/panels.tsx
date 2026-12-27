import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import {
  LiveFrameProvider,
  createLiveFrameClient,
  liveFrame,
} from '../../../../src/client/index.ts'
import { routes } from '../routes.ts'

function useLiveClient(handle: Handle<any>, retryMs = 60) {
  let client = createLiveFrameClient({
    endpointUrl: routes.liveStream.href(),
    recoveryJitterMs: 0,
    backoff: {
      baseDelayMs: retryMs,
      maxDelayMs: retryMs,
      jitterRatio: 0,
    },
  })
  handle.signal.addEventListener('abort', () => client.close(), { once: true })
  return client
}

export const MultiplexDashboard = clientEntry(
  import.meta.url,
  function MultiplexDashboard(handle: Handle<{ initialAlpha: string; initialBeta: string[] }>) {
    let client = useLiveClient(handle)

    return () => (
      <LiveFrameProvider client={client}>
        <section data-hydrated="multiplex">
          <div id="panel-a" mix={liveFrame({ topic: 'alpha', target: 'panel-a' })}>
            {handle.props.initialAlpha}
          </div>
          <ul id="panel-b" mix={liveFrame({ topic: 'beta', target: 'panel-b' })}>
            {handle.props.initialBeta.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </section>
      </LiveFrameProvider>
    )
  },
)

export const ResyncStatusPanel = clientEntry(
  import.meta.url,
  function ResyncStatusPanel(handle: Handle<{ revision: number; label: string }>) {
    let client = useLiveClient(handle)

    return () => (
      <LiveFrameProvider client={client}>
        <section data-hydrated="resync">
          <p id="server-revision">
            rev:{handle.props.revision}:{handle.props.label}
          </p>
          <ul
            id="status-events"
            mix={liveFrame({ topic: 'status', target: 'status-frame' })}
          ></ul>
        </section>
      </LiveFrameProvider>
    )
  },
)

function ToggleChild(_handle: Handle) {
  return () => (
    <div id="toggle-box" mix={liveFrame({ topic: 'toggle', target: 'toggle-box' })}>
      active
    </div>
  )
}

export const ToggleLivePanel = clientEntry(
  import.meta.url,
  function ToggleLivePanel(handle: Handle) {
    let client = useLiveClient(handle)
    let visible = true

    return () => (
      <LiveFrameProvider client={client}>
        <section data-hydrated="toggle">
          <button
            id="toggle-btn"
            type="button"
            mix={on('click', () => {
              visible = !visible
              handle.update()
            })}
          >
            {visible ? 'Unmount' : 'Mount'}
          </button>
          {visible ? <ToggleChild /> : <p id="unmounted-state">off</p>}
        </section>
      </LiveFrameProvider>
    )
  },
)

export const DocList = clientEntry(import.meta.url, function DocList(handle: Handle<{ items: string[] }>) {
  let client = useLiveClient(handle)

  return () => (
    <section data-hydrated="doc">
      <button id="reload" type="button" mix={on('click', () => void handle.frame.reload())}>
        reload
      </button>
      <ul id="doc" mix={liveFrame({ client, topic: 'doc', target: 'doc' })}>
        {handle.props.items.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <svg id="chart" width="20" height="20" mix={liveFrame({ client, topic: 'doc', target: 'chart' }) as any}></svg>
      <div id="markup" mix={liveFrame({ client, topic: 'doc', target: 'markup' })}></div>
    </section>
  )
})
