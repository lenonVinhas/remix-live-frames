import type { FrameHandle, Handle, RemixNode } from 'remix/component'

import type { LiveFramePatch, LiveFrameResyncPayload } from '../shared/index.ts'
import type { LiveFrameClient } from './connection.ts'

/** Props of {@link LiveFrameProvider}. */
export interface LiveFrameProviderProps {
  /** Client shared by every descendant mixin. */
  readonly client: LiveFrameClient
  /** Content that can use the client. */
  readonly children?: RemixNode
}

/** Component that makes a {@link LiveFrameClient} available to descendant `liveFrame()` mixins, so all regions share one `EventSource`. */
export function LiveFrameProvider(
  handle: Handle<LiveFrameProviderProps, LiveFrameClient>,
): () => RemixNode {
  handle.context.set(handle.props.client)

  return () => {
    handle.context.set(handle.props.client)
    return handle.props.children
  }
}

/** Options for {@link connectLiveFrame}. */
export interface ConnectLiveFrameOptions {
  /** Client to subscribe with. */
  readonly client: LiveFrameClient
  /** Topic to subscribe to. */
  readonly topic: string
  /** Target name patches must address. */
  readonly target: string
  /** Frame handle patches are applied through (`replace` only). */
  readonly frame: FrameHandle
  /** Optional host element for `append` and `prepend`. */
  readonly element?: Element
  /** Called after a patch is applied. */
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  /** Called when the server requests a resync. */
  readonly onResync?: (payload: LiveFrameResyncPayload) => void | Promise<void>
  /** Aborting unsubscribes. */
  readonly signal?: AbortSignal
}

/**
 * Subscribes a `<Frame>` handle to a topic without the mixin.
 *
 * @returns A function that unsubscribes.
 */
export function connectLiveFrame(options: ConnectLiveFrameOptions): () => void {
  return options.client.subscribe({
    topic: options.topic,
    target: options.target,
    frame: options.frame,
    element: options.element,
    onPatch: options.onPatch,
    onResync: options.onResync,
    signal: options.signal,
  })
}
