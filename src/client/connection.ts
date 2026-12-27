import type { FrameHandle } from 'remix/component'

import {
  LIVE_FRAME_EVENTS,
  LIVE_FRAME_QUERY_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_TOPIC,
  computeReconnectDelay,
  parseEventId,
  parsePatchPayload,
  parseResyncPayload,
  validateTarget,
  validateTopic,
} from '../shared/index.ts'
import type {
  BackoffOptions,
  LiveFramePatch,
  LiveFrameResyncPayload,
} from '../shared/index.ts'
import { applyFramePatch } from './patch.ts'

/** Connection state of a {@link LiveFrameClient}. */
export type LiveFrameConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed'

/** Options for {@link createLiveFrameClient}. */
export interface LiveFrameClientOptions {
  /** URL of the SSE endpoint. Must resolve to `http:` or `https:`. Topics are appended as `topic` query parameters. */
  readonly endpointUrl: string
  /** Reconnection backoff tuning. */
  readonly backoff?: BackoffOptions
  /** Maximum consecutive reconnection attempts before closing for good. Default: unlimited. */
  readonly maxRetries?: number
  /** Send cookies on cross-origin requests. */
  readonly withCredentials?: boolean
  /** Skip HTML sanitization. **Unsafe** for untrusted HTML. */
  readonly trustScripts?: boolean
  /** Custom sanitizer replacing the built-in one. */
  readonly sanitizeHtml?: (html: string) => string
  /** Custom `EventSource` constructor, for tests or polyfills. */
  readonly eventSourceFactory?: (url: string, init: EventSourceInit) => EventSource
  /** Called for non-fatal errors such as a failing patch. Exceptions it throws are contained. */
  readonly onError?: (error: unknown) => void
}

/** A region subscribing to a topic and target. */
export interface LiveFrameSubscription {
  /** Topic to subscribe to. */
  readonly topic: string
  /** Target name patches must address. */
  readonly target: string
  /** Frame handle for `replace` and for reload on resync. */
  readonly frame?: FrameHandle
  /** Host element for `append`, `prepend` and element-level `replace`. */
  readonly element?: Element
  /** Called after a patch is applied. */
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  /** Called when the server requests a resync. */
  readonly onResync?: (payload: LiveFrameResyncPayload) => void | Promise<void>
  /** Aborting unsubscribes. */
  readonly signal?: AbortSignal
}

/** A multiplexed live-frame connection. All subscriptions share one `EventSource`, which is opened lazily and closed when the last one unsubscribes. */
export interface LiveFrameClient {
  /** Current connection state. */
  readonly status: LiveFrameConnectionStatus
  /** ID of the last event received, used to resume after reconnecting. */
  readonly lastEventId: string | null
  /** Observability target dispatching `CustomEvent`s: `statuschange` (detail: new status), `patch` (detail: the patch), `resync` (detail: the resync payload) and `error` (detail: the error). */
  readonly events: EventTarget
  /** Adds a subscription and returns a function that removes it. */
  subscribe(subscription: LiveFrameSubscription): () => void
  /** Closes the connection and drops every subscription. The client cannot be reused afterwards. */
  close(): void
}

interface InternalSubscription {
  readonly topic: string
  readonly target: string
  readonly frame?: FrameHandle
  readonly element?: Element
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  readonly onResync?: (payload: LiveFrameResyncPayload) => void | Promise<void>
  readonly unsubscribe: () => void
}

const EVENT_SOURCE_CLOSED = 2

function shouldAdvanceEventId(current: string | null, next: string): boolean {
  let trimmed = next.trim()
  if (!trimmed) return false
  if (!current) return true
  let curParsed = parseEventId(current)
  let nextParsed = parseEventId(trimmed)
  if (curParsed) {
    if (!nextParsed) return false
    if (curParsed.epoch === nextParsed.epoch) {
      return nextParsed.seq >= curParsed.seq
    }
  }
  return true
}

function buildStreamUrl(
  endpointUrl: string,
  topics: readonly string[],
  lastEventId: string | null,
): string {
  let base =
    typeof window !== 'undefined' && window.location ? window.location.href : 'http://localhost'
  let url = new URL(endpointUrl, base)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError(`Invalid live frame endpoint protocol: ${url.protocol}`)
  }
  url.searchParams.delete(LIVE_FRAME_QUERY_TOPIC)
  for (let topic of topics) {
    url.searchParams.append(LIVE_FRAME_QUERY_TOPIC, topic)
  }
  if (lastEventId) {
    url.searchParams.set(LIVE_FRAME_QUERY_LAST_EVENT_ID, lastEventId)
  } else {
    url.searchParams.delete(LIVE_FRAME_QUERY_LAST_EVENT_ID)
  }
  return url.toString()
}

/**
 * Creates a client for one SSE endpoint. Subscriptions are coalesced in a microtask so that several regions mounted together open a single connection.
 *
 * @example
 * ```ts
 * let client = createLiveFrameClient({ endpointUrl: '/_live/frames' })
 * let stop = client.subscribe({ topic: 'chat', target: 'messages', element })
 * ```
 */
export function createLiveFrameClient(options: LiveFrameClientOptions): LiveFrameClient {
  let rawMaxRetries = options.maxRetries
  let maxRetries =
    typeof rawMaxRetries === 'number' && Number.isFinite(rawMaxRetries)
      ? Math.max(0, Math.floor(rawMaxRetries))
      : Number.POSITIVE_INFINITY
  let withCredentials = options.withCredentials ?? false
  let createEventSource =
    options.eventSourceFactory ??
    ((url: string, init: EventSourceInit) => new EventSource(url, init))

  let status: LiveFrameConnectionStatus = 'idle'
  let lastEventId: string | null = null
  let events = new EventTarget()
  let subscriptions = new Set<InternalSubscription>()

  let activeSource: EventSource | null = null
  let activeTopicsKey = ''
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconcileScheduled = false
  let closedPermanently = false
  let waitingForOnline = false

  function setStatus(next: LiveFrameConnectionStatus): void {
    if (status === next) return
    status = next
    events.dispatchEvent(new CustomEvent('statuschange', { detail: next }))
  }

  function reportError(error: unknown): void {
    try {
      options.onError?.(error)
    } catch {
      // Isolate user error-hook failures so error event dispatch still proceeds.
    }
    events.dispatchEvent(new CustomEvent('error', { detail: error }))
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function removeOnlineListener(): void {
    if (waitingForOnline && typeof window !== 'undefined') {
      waitingForOnline = false
      window.removeEventListener('online', handleOnline)
    }
  }

  function handleOnline(): void {
    removeOnlineListener()
    if (!closedPermanently && subscriptions.size > 0) {
      reconnectAttempt = 0
      reconcileConnection(true)
    }
  }

  function closeActiveSource(): void {
    let source = activeSource
    activeSource = null
    if (source) {
      source.close()
    }
  }

  function permanentlyClose(): void {
    if (closedPermanently) return
    closedPermanently = true
    clearReconnectTimer()
    removeOnlineListener()
    closeActiveSource()
    for (let sub of Array.from(subscriptions)) {
      sub.unsubscribe()
    }
    subscriptions.clear()
    activeTopicsKey = ''
    lastEventId = null
    setStatus('closed')
  }

  function getSortedTopics(): string[] {
    let topicSet = new Set<string>()
    for (let sub of subscriptions) {
      topicSet.add(sub.topic)
    }
    return Array.from(topicSet).sort()
  }

  function scheduleReconnect(): void {
    if (closedPermanently || subscriptions.size === 0) return
    clearReconnectTimer()

    if (reconnectAttempt >= maxRetries) {
      permanentlyClose()
      return
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false && typeof window !== 'undefined') {
      setStatus('reconnecting')
      if (!waitingForOnline) {
        waitingForOnline = true
        window.addEventListener('online', handleOnline, { once: true })
      }
      return
    }

    let delay = computeReconnectDelay(reconnectAttempt, options.backoff)
    reconnectAttempt++
    setStatus('reconnecting')

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (closedPermanently || subscriptions.size === 0) return
      reconcileConnection(true)
    }, delay)
  }

  function openConnection(topics: readonly string[]): void {
    closeActiveSource()
    clearReconnectTimer()
    removeOnlineListener()

    let url: string
    try {
      url = buildStreamUrl(options.endpointUrl, topics, lastEventId)
    } catch (error) {
      permanentlyClose()
      reportError(error)
      return
    }

    let source: EventSource
    try {
      source = createEventSource(url, { withCredentials })
    } catch (error) {
      scheduleReconnect()
      reportError(error)
      return
    }

    activeSource = source
    activeTopicsKey = topics.join('\0')
    setStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting')

    source.addEventListener('open', () => {
      if (source !== activeSource) return
      reconnectAttempt = 0
      setStatus('open')
    })

    source.addEventListener(LIVE_FRAME_EVENTS.patch, (rawEvent) => {
      if (source !== activeSource) return
      let message = rawEvent as MessageEvent
      let eventId = typeof message.lastEventId === 'string' ? message.lastEventId.trim() : ''
      let rawData = typeof message.data === 'string' ? message.data : ''
      let patch = parsePatchPayload(rawData, eventId)
      if (!patch) return

      if (shouldAdvanceEventId(lastEventId, eventId)) {
        lastEventId = eventId
      }

      events.dispatchEvent(new CustomEvent('patch', { detail: patch }))

      for (let sub of Array.from(subscriptions)) {
        if (sub.topic !== patch.topic || sub.target !== patch.target) continue
        if (sub.onPatch) {
          let handler = sub.onPatch
          void Promise.resolve()
            .then(() => {
              if (closedPermanently || !subscriptions.has(sub)) return
              return handler(patch)
            })
            .catch(reportError)
        } else {
          void Promise.resolve()
            .then(() => {
              if (closedPermanently || !subscriptions.has(sub)) return
              return applyFramePatch(patch, {
                frame: sub.frame,
                element: sub.element,
                trustScripts: options.trustScripts,
                sanitizeHtml: options.sanitizeHtml,
              })
            })
            .catch(reportError)
        }
      }
    })

    source.addEventListener(LIVE_FRAME_EVENTS.resync, (rawEvent) => {
      if (source !== activeSource) return
      let message = rawEvent as MessageEvent
      let eventId = typeof message.lastEventId === 'string' ? message.lastEventId.trim() : ''
      let rawData = typeof message.data === 'string' ? message.data : ''
      let resync = parseResyncPayload(rawData)
      if (!resync) return

      if (shouldAdvanceEventId(lastEventId, eventId)) {
        lastEventId = eventId
      }

      events.dispatchEvent(new CustomEvent('resync', { detail: resync }))

      for (let sub of Array.from(subscriptions)) {
        if (resync.topic !== '*' && sub.topic !== resync.topic) continue
        if (sub.frame) {
          let frame = sub.frame
          void Promise.resolve()
            .then(() => {
              if (closedPermanently || !subscriptions.has(sub)) return
              return frame.reload()
            })
            .catch(reportError)
        }
        if (sub.onResync) {
          let onResync = sub.onResync
          void Promise.resolve()
            .then(() => {
              if (closedPermanently || !subscriptions.has(sub)) return
              return onResync(resync)
            })
            .catch(reportError)
        }
      }
    })

    source.addEventListener('error', (errEvent) => {
      if (source !== activeSource) return
      if (source.readyState === EVENT_SOURCE_CLOSED) {
        closeActiveSource()
        scheduleReconnect()
      } else {
        setStatus('reconnecting')
      }
      reportError(errEvent)
    })
  }

  function reconcileConnection(forceReopen = false): void {
    if (closedPermanently) return
    let topics = getSortedTopics()
    if (topics.length === 0) {
      closeActiveSource()
      clearReconnectTimer()
      removeOnlineListener()
      activeTopicsKey = ''
      lastEventId = null
      reconnectAttempt = 0
      setStatus('idle')
      return
    }

    let nextKey = topics.join('\0')
    if (!forceReopen && activeSource && activeTopicsKey === nextKey && activeSource.readyState !== EVENT_SOURCE_CLOSED) {
      return
    }

    openConnection(topics)
  }

  function scheduleReconcile(): void {
    if (closedPermanently || reconcileScheduled) return
    reconcileScheduled = true
    queueMicrotask(() => {
      reconcileScheduled = false
      reconcileConnection(false)
    })
  }

  return {
    get status() {
      return status
    },
    get lastEventId() {
      return lastEventId
    },
    events,

    subscribe(sub) {
      if (closedPermanently || sub.signal?.aborted) {
        return () => {}
      }

      let topic = validateTopic(sub.topic)
      let target = validateTarget(sub.target)
      let active = true

      let entry: InternalSubscription = {
        topic,
        target,
        frame: sub.frame,
        element: sub.element,
        onPatch: sub.onPatch,
        onResync: sub.onResync,
        unsubscribe: () => {
          if (!active) return
          active = false
          sub.signal?.removeEventListener('abort', entry.unsubscribe)
          subscriptions.delete(entry)
          scheduleReconcile()
        },
      }

      subscriptions.add(entry)
      sub.signal?.addEventListener('abort', entry.unsubscribe, { once: true })
      scheduleReconcile()

      return entry.unsubscribe
    },

    close() {
      permanentlyClose()
    },
  }
}
