import { createMixin } from 'remix/component'
import type { FrameReloadStartEvent } from 'remix/component'

import { LiveFrameProvider } from './component.ts'
import type { LiveFrameClient } from './connection.ts'
import type { LiveFrameRejectedPayload } from '../shared/index.ts'

/** Options for the {@link liveStatus} mixin. */
export interface LiveStatusOptions {
  /** Client to watch. Default: the one provided by an ancestor `<LiveFrameProvider>`. */
  readonly client?: LiveFrameClient
}

/**
 * Mixin that keeps the state of the connection on its host element, so that a page can show it is no longer live
 * with CSS alone. It sets `data-live-status` to the client's `status`, and `data-live-rejected` to the number of
 * topics that are not being served, when there are any.
 *
 * The attributes exist only in the browser: style their absence like `connecting`.
 *
 * @example
 * ```tsx
 * <p role="status" mix={liveStatus()}>Reconnecting…</p>
 * ```
 */
export const liveStatus = createMixin<HTMLElement, [options?: LiveStatusOptions]>(
  (handle) => {
    let currentOptions: LiveStatusOptions | undefined
    let node: HTMLElement | undefined
    let watched: LiveFrameClient | undefined
    let stopWatching: AbortController | undefined
    let rejected = 0

    function apply(): void {
      if (!node || !watched) return
      node.setAttribute('data-live-status', watched.status)
      if (rejected > 0) node.setAttribute('data-live-rejected', String(rejected))
      else node.removeAttribute('data-live-rejected')
    }

    function stop(): void {
      stopWatching?.abort()
      stopWatching = undefined
      watched = undefined
    }

    function watch(): void {
      if (!node) return
      let client = currentOptions?.client ?? handle.context.get(LiveFrameProvider)
      if (!client) {
        throw new Error('liveStatus() mixin requires a LiveFrameClient via options.client or an ancestor <LiveFrameProvider>.')
      }
      if (client === watched) return apply()

      stop()
      watched = client
      rejected = 0
      stopWatching = new AbortController()
      let { signal } = stopWatching
      client.events.addEventListener(
        'statuschange',
        () => {
          // A new connection reports its refusals again.
          if (client.status !== 'open') rejected = 0
          apply()
        },
        { signal },
      )
      client.events.addEventListener(
        'rejected',
        (event) => {
          rejected = (event as CustomEvent<LiveFrameRejectedPayload>).detail.topics.length
          apply()
        },
        { signal },
      )
      apply()
    }

    handle.addEventListener('insert', (event) => {
      node = event.node
      watch()
    })

    // A reload brings back the server's markup, without the attributes.
    handle.frame?.addEventListener?.(
      'reloadStart',
      (event) => void (event as FrameReloadStartEvent).finished.then(apply, () => {}),
      { signal: handle.signal },
    )

    handle.addEventListener('remove', () => {
      node = undefined
      stop()
    })

    return (options) => {
      currentOptions = options
      watch()
      return handle.element
    }
  },
  { ssr: false },
)
