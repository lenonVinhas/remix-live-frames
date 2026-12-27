import { createMixin } from 'remix/component'

import type { LiveFramePatch, LiveFrameResyncPayload } from '../shared/index.ts'
import { LiveFrameProvider } from './component.ts'
import type { LiveFrameClient } from './connection.ts'

/** Options for the {@link liveFrame} mixin. */
export interface LiveFrameMixinOptions {
  /** Topic to subscribe to. */
  readonly topic: string
  /** Target name patches must address. */
  readonly target: string
  /** Client to use. Default: the one provided by an ancestor `<LiveFrameProvider>`. */
  readonly client?: LiveFrameClient
  /** `'self'` applies patches through the enclosing `<Frame>` handle (`replace` only, and `resync` reloads that frame). Default `'none'`: patches apply to the host element. */
  readonly targetFrame?: 'self' | 'none'
  /** Called after a patch is applied. */
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  /** Called when the server requests a resync. */
  readonly onResync?: (payload: LiveFrameResyncPayload) => void | Promise<void>
}

/**
 * Mixin that subscribes its host element to a topic and target, and unsubscribes when the element is removed or the component is torn down.
 *
 * @example
 * ```tsx
 * <ul mix={liveFrame({ topic: 'chat', target: 'messages' })} />
 * ```
 */
export const liveFrame = createMixin<HTMLElement, [options: LiveFrameMixinOptions]>(
  (handle) => {
    let currentOptions: LiveFrameMixinOptions | undefined
    let boundNode: HTMLElement | undefined
    let unsubscribe: (() => void) | undefined
    let activeKey = ''
    let activeClient: LiveFrameClient | undefined
    let activeOnPatch: LiveFrameMixinOptions['onPatch']
    let activeOnResync: LiveFrameMixinOptions['onResync']

    function disconnect(): void {
      unsubscribe?.()
      unsubscribe = undefined
      activeKey = ''
      activeClient = undefined
      activeOnPatch = undefined
      activeOnResync = undefined
    }

    function syncSubscription(): void {
      if (!boundNode || !currentOptions) return

      let client = currentOptions.client ?? handle.context.get(LiveFrameProvider)
      if (!client) {
        disconnect()
        throw new Error(
          'liveFrame() mixin requires a LiveFrameClient via options.client or an ancestor <LiveFrameProvider>.',
        )
      }

      let useFrame = currentOptions.targetFrame === 'self'
      let nextKey = `${currentOptions.topic}\0${currentOptions.target}\0${useFrame ? 'self' : 'none'}`
      if (
        unsubscribe &&
        activeKey === nextKey &&
        activeClient === client &&
        activeOnPatch === currentOptions.onPatch &&
        activeOnResync === currentOptions.onResync
      ) {
        return
      }

      disconnect()
      let nextUnsub = client.subscribe({
        topic: currentOptions.topic,
        target: currentOptions.target,
        element: boundNode,
        frame: useFrame ? handle.frame : undefined,
        onPatch: currentOptions.onPatch,
        onResync: currentOptions.onResync,
        signal: handle.signal,
      })

      unsubscribe = nextUnsub
      activeKey = nextKey
      activeClient = client
      activeOnPatch = currentOptions.onPatch
      activeOnResync = currentOptions.onResync
    }

    handle.addEventListener('insert', (event) => {
      boundNode = event.node
      syncSubscription()
    })

    handle.addEventListener('remove', () => {
      boundNode = undefined
      disconnect()
    })

    return (options) => {
      currentOptions = options
      if (boundNode) {
        syncSubscription()
      }
      return handle.element
    }
  },
  { ssr: false },
)
