import type { FrameHandle } from 'remix/component'

import {
  LIVE_FRAME_EVENTS,
  LIVE_FRAME_PROTOCOL_VERSION,
  LIVE_FRAME_QUERY_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_SKIP_REPLAY,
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
  LiveFrameRejectedPayload,
  LiveFrameResyncPayload,
} from '../shared/index.ts'
import { applyFramePatch, patchedNodes, removePatchedNodes } from './patch.ts'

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
  /**
   * After this long hidden, a tab closes its connection and resumes when shown, missing nothing. It needs a point
   * to resume from: `initialEventId`, or an event received. Default: `5000` when the page was served over
   * HTTP/1.x, where browsers allow six connections per origin and each tab holds one; otherwise never.
   * `null` keeps the connection always.
   */
  readonly closeHiddenAfterMs?: number | null
  /**
   * Position of the stream when the server rendered the page, from `broker.cursor()`. The first connection
   * receives what was published since then. Anything that is not an event ID is ignored.
   */
  readonly initialEventId?: string | null
  /** Upper bound of the random wait before reloading after a resync, so that the pages of a restarted server do not reload at once. Default `1000`. */
  readonly recoveryJitterMs?: number
  /** Used to learn why a connection was refused. Default: `fetch`, when no `eventSourceFactory` is given. */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Time a connection attempt has to open before it is abandoned and retried. Default `30000`. */
  readonly connectTimeoutMs?: number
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
  /** Frame handle for `replace`, and reloaded on resync. */
  readonly frame?: FrameHandle
  /** Frame reloaded on resync for a region whose patches apply to `element`. */
  readonly recoveryFrame?: FrameHandle
  /** Host element for `append`, `prepend` and element-level `replace`. */
  readonly element?: Element
  /** Called after a patch is applied. */
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  /** Called when the server requests a resync. Giving it replaces the automatic reload of `frame` or `recoveryFrame`. */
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
  /** Observability target dispatching `CustomEvent`s: `statuschange` (detail: new status), `patch` (detail: the patch), `resync` (detail: the resync payload), `rejected` (detail: the topics over the server limit), `denied` (detail: `{ status }`; the client then closes), `incompatible` (detail: the client and server protocol versions; the client then closes) and `error` (detail: the error). */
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
  readonly recoveryFrame?: FrameHandle
  readonly element?: Element
  readonly onPatch?: (patch: LiveFramePatch) => void | Promise<void>
  readonly onResync?: (payload: LiveFrameResyncPayload) => void | Promise<void>
  readonly unsubscribe: () => void
}

const isTrustedTypesRefusal = (error: unknown) =>
  // Chromium and WebKit name the type; Firefox speaks of a "sink type mismatch". A failed fetch is also
  // a `TypeError`, and loading the page again while offline would lose it, so the message is checked.
  error instanceof TypeError && /TrustedHTML|Sink type mismatch/i.test(error.message)
// Remix turns even `location.reload()` into its own reload, unless the navigation carries this marker.
function loadPageAgain(): void {
  let navigation = (window as { navigation?: { reload(options: { info: string }): void } }).navigation
  if (navigation) navigation.reload({ info: 'remix-document-reload' })
  else window.location.reload()
}

const topicsKey = (topics: readonly string[]) => [...topics].sort().join('\0')
const EVENT_SOURCE_CONNECTING = 0
const EVENT_SOURCE_CLOSED = 2
// Common proxies refuse longer request lines, which would stop every region on the page.
const HIDDEN_TIMEOUT_MS = 5_000
const MAX_URL_LENGTH = 8_000
const DEFAULT_CONNECT_TIMEOUT_MS = 30_000
// Heartbeats that may be missed, and a half more, before a connection is taken for dead.
const SILENT_HEARTBEATS = 2.5
// Lets the resync events of several topics end up in one reload.
const RECOVERY_DELAY_MS = 30
const DEFAULT_RECOVERY_JITTER_MS = 1_000
const PROBE_EVERY_ATTEMPTS = 5
// Replacements of a region closer together than this are applied once, with the latest.
const REPLACE_INTERVAL_MS = 32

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
  skipReplay: readonly string[],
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
  url.searchParams.delete(LIVE_FRAME_QUERY_SKIP_REPLAY)
  for (let topic of skipReplay) {
    url.searchParams.append(LIVE_FRAME_QUERY_SKIP_REPLAY, topic)
  }
  return url.toString()
}

/** The leading topics whose URL stays within `MAX_URL_LENGTH`. */
function fitInUrl(endpointUrl: string, topics: readonly string[], skipsReplay: (topic: string) => boolean) {
  let param = (name: string, value: string) => new URLSearchParams([[name, value]]).toString().length + 1
  // Room for the origin of a relative endpoint and for `lastEventId`.
  let length = endpointUrl.length + 128
  let count = 0
  for (let topic of topics) {
    length += param(LIVE_FRAME_QUERY_TOPIC, topic)
    if (skipsReplay(topic)) length += param(LIVE_FRAME_QUERY_SKIP_REPLAY, topic)
    if (length > MAX_URL_LENGTH && count > 0) break
    count++
  }
  return topics.slice(0, count)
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
  let initialEventId = options.initialEventId?.trim() ?? ''
  let lastEventId: string | null = parseEventId(initialEventId) ? initialEventId : null
  // Until a connection opens, every topic comes from the rendered page and needs that history.
  let resumingFromRender = lastEventId !== null
  let events = new EventTarget()
  let subscriptions = new Set<InternalSubscription>()

  let activeSource: EventSource | null = null
  let activeTopicsKey = ''
  // Topics of the last connection that opened. Only these may be resumed from lastEventId.
  let liveTopics = new Set<string>()
  // Closed on purpose while the tab is hidden.
  let paused = false
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconcileScheduled = false
  let closedPermanently = false
  let connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null
  let watchdogMs = 0
  let lastActivity = 0
  // Silence that means a dead connection, as announced by the server. 0 if it sends no heartbeats.
  let silenceMs = 0
  let listeningToPage = false
  // Frames being recovered. `again` records a resync that arrived during the reload.
  let recoveries = new Map<FrameHandle, { again: boolean }>()
  let recoveryJitterMs = options.recoveryJitterMs ?? DEFAULT_RECOVERY_JITTER_MS
  let probe = options.fetch ?? (options.eventSourceFactory ? undefined : (url: string, init: RequestInit) => fetch(url, init))
  // Regions that replaced just now, with the replacement waiting for the interval to end, if any.
  let held = new Map<InternalSubscription, { next?: LiveFramePatch }>()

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

  function clearWatchdog(): void {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
    }
    watchdogMs = 0
  }

  function isSilent(): boolean {
    return watchdogMs > 0 && Date.now() - lastActivity >= watchdogMs
  }

  // Restarts the count of silence. `0` stops watching.
  function watch(ms: number): void {
    lastActivity = Date.now()
    if (ms === watchdogMs && watchdogTimer !== null) return
    clearWatchdog()
    if (ms <= 0) return
    watchdogMs = ms
    let check = () => {
      // Activity since the timer was set: wait for what is left.
      if (!isSilent()) {
        watchdogTimer = setTimeout(check, lastActivity + watchdogMs - Date.now())
        return
      }
      abandonConnection()
    }
    watchdogTimer = setTimeout(check, ms)
  }

  function abandonConnection(): void {
    closeActiveSource()
    scheduleReconnect()
    reportError(new Error('Live frame connection went silent'))
  }

  function reopen(): void {
    if (closedPermanently || subscriptions.size === 0) return
    reconnectAttempt = 0
    reconcileConnection(true)
  }

  // A connection that looks open may not have survived the outage. One that the browser is already
  // retrying is left alone: it keeps the server's `retry:` and `Last-Event-ID`.
  function handleOnline(): void {
    if (activeSource?.readyState !== EVENT_SOURCE_CONNECTING) reopen()
  }

  // A page restored from the back/forward cache holds a connection the browser has already cut.
  function handlePageShow(event: Event): void {
    if ((event as PageTransitionEvent).persisted) reopen()
  }

  // Timers of a frozen or throttled tab do not fire on time, so look again when the tab is shown.
  function handleVisibility(): void {
    if (document.visibilityState === 'hidden') return pauseLater()
    clearHiddenTimer()
    if (paused) {
      paused = false
      reconcileConnection(true)
    } else if (activeSource && isSilent()) {
      reopen()
    }
  }

  function hiddenTimeout(): number | null {
    if (options.closeHiddenAfterMs !== undefined) return options.closeHiddenAfterMs
    let page = globalThis.performance?.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
    return page?.nextHopProtocol?.startsWith('http/1') ? HIDDEN_TIMEOUT_MS : null
  }

  function clearHiddenTimer(): void {
    if (hiddenTimer !== null) clearTimeout(hiddenTimer)
    hiddenTimer = null
  }

  function pauseLater(): void {
    let ms = hiddenTimeout()
    if (ms === null || paused || hiddenTimer !== null) return
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null
      // Without a resume point, what is published meanwhile would be lost.
      if (closedPermanently || !activeSource || lastEventId === null) return
      paused = true
      clearReconnectTimer()
      closeActiveSource()
      setStatus('idle')
    }, ms)
  }

  function listenToPage(listen: boolean): void {
    if (listen === listeningToPage || typeof window === 'undefined') return
    listeningToPage = listen
    if (!listen) {
      clearHiddenTimer()
      paused = false
    }
    if (listen) {
      window.addEventListener?.('online', handleOnline)
      window.addEventListener?.('pageshow', handlePageShow)
      if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', handleVisibility)
    } else {
      window.removeEventListener?.('online', handleOnline)
      window.removeEventListener?.('pageshow', handlePageShow)
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', handleVisibility)
    }
  }

  function closeActiveSource(): void {
    let source = activeSource
    activeSource = null
    clearWatchdog()
    if (source) {
      source.close()
    }
  }

  function permanentlyClose(): void {
    if (closedPermanently) return
    closedPermanently = true
    clearReconnectTimer()
    listenToPage(false)
    closeActiveSource()
    for (let sub of Array.from(subscriptions)) {
      sub.unsubscribe()
    }
    subscriptions.clear()
    activeTopicsKey = ''
    lastEventId = null
    setStatus('closed')
  }

  // In subscription order: a server with a topic limit keeps the regions that asked first.
  function getTopics(): string[] {
    let topicSet = new Set<string>()
    for (let sub of subscriptions) {
      topicSet.add(sub.topic)
    }
    return Array.from(topicSet)
  }

  function scheduleReconnect(): void {
    if (closedPermanently || subscriptions.size === 0) return
    clearReconnectTimer()

    if (reconnectAttempt >= maxRetries) {
      permanentlyClose()
      return
    }

    // Offline: the `online` listener reconnects.
    if (typeof navigator !== 'undefined' && navigator.onLine === false && typeof window !== 'undefined') {
      setStatus('reconnecting')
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

  // `EventSource` hides the status of a refused connection, so ask again to learn whether retrying can help.
  async function checkRefusal(url: string): Promise<void> {
    if (!probe) return
    let abort = new AbortController()
    let status: number
    try {
      let response = await probe(url, {
        headers: { Accept: 'text/event-stream' },
        credentials: withCredentials ? 'include' : 'same-origin',
        signal: abort.signal,
      })
      status = response.status
    } catch {
      return
    } finally {
      abort.abort()
    }
    if (closedPermanently || (status !== 401 && status !== 403)) return
    events.dispatchEvent(new CustomEvent('denied', { detail: { status } }))
    permanentlyClose()
    reportError(new Error(`Live frame connection refused with status ${status}; not retrying`))
  }

  function applyPatch(sub: InternalSubscription, patch: LiveFramePatch): void {
    // With no region able to take this mode, onPatch is the only handler.
    let canApply = Boolean(sub.element || (sub.frame && patch.mode === 'replace'))
    void Promise.resolve()
      .then(() => {
        if (closedPermanently || !subscriptions.has(sub)) return
        if (!canApply && sub.onPatch) return sub.onPatch(patch)
        if (patch.rendered && !sub.frame) {
          reportError(
            new Error(`Components of "${sub.target}" stay inactive: publishRendered() needs a subscription with a frame`),
          )
        }
        let applied = applyFramePatch(patch, {
          frame: sub.frame,
          element: sub.element,
          trustScripts: options.trustScripts,
          sanitizeHtml: options.sanitizeHtml,
        })
        return sub.onPatch ? applied.then(() => sub.onPatch?.(patch)) : applied
      })
      .catch(reportError)
  }

  // Applies a replacement right away, then at most one per interval: what it replaced would not be seen.
  function replaceSoon(sub: InternalSubscription, patch: LiveFramePatch): void {
    let hold = held.get(sub)
    if (hold) {
      hold.next = patch
      return
    }
    held.set(sub, {})
    applyPatch(sub, patch)
    setTimeout(() => {
      let next = held.get(sub)?.next
      held.delete(sub)
      if (next) replaceSoon(sub, next)
    }, REPLACE_INTERVAL_MS)
  }

  // An append or prepend must come after the replacement that preceded it.
  function flushHeld(sub: InternalSubscription): void {
    let hold = held.get(sub)
    if (!hold?.next) return
    applyPatch(sub, hold.next)
    hold.next = undefined
  }

  /** Reloads a frame, once for all the regions that ask at about the same time. */
  function recover(frame: FrameHandle): void {
    let running = recoveries.get(frame)
    if (running) {
      running.again = true
      return
    }
    let state = { again: false }
    recoveries.set(frame, state)
    setTimeout(() => {
      // Resyncs that arrived during the delay are covered by the reload that starts now.
      state.again = false
      void reload(frame)
        .catch(reportError)
        .finally(() => {
          recoveries.delete(frame)
          if (state.again && !closedPermanently) recover(frame)
        })
    }, RECOVERY_DELAY_MS + (options.backoff?.random ?? Math.random)() * recoveryJitterMs)
  }

  async function reload(frame: FrameHandle): Promise<void> {
    if (closedPermanently) return
    // The server renders these again. The mixin also removes them; manual subscriptions rely on this.
    let stale = Array.from(subscriptions)
      .filter((sub) => sub.element && (sub.frame ?? sub.recoveryFrame) === frame)
      .map((sub) => ({ element: sub.element!, nodes: patchedNodes(sub.element!) }))
    let signal: AbortSignal
    try {
      signal = await frame.reload()
    } catch (error) {
      // Remix writes a reloaded frame with `innerHTML`, which Trusted Types refuses. A full page load
      // goes through the browser's parser instead: it costs the page's state, and nothing stays stale.
      if (!isTrustedTypesRefusal(error) || typeof window === 'undefined') throw error
      reportError(error)
      loadPageAgain()
      return
    }
    if (signal?.aborted) return
    for (let { element, nodes } of stale) removePatchedNodes(element, nodes)
  }

  function reportRejected(detail: LiveFrameRejectedPayload): void {
    for (let topic of detail.topics) liveTopics.delete(topic)
    events.dispatchEvent(new CustomEvent('rejected', { detail }))
    let limit =
      detail.reason === 'url_too_long' ? `URL limit of ${detail.limit} characters` : `limit of ${detail.limit} topics`
    reportError(new Error(`Live frame ${limit} reached; not receiving: ${detail.topics.join(', ')}`))
  }

  function openConnection(allTopics: readonly string[]): void {
    closeActiveSource()
    clearReconnectTimer()
    listenToPage(true)
    if (paused) return
    // A tab opened in the background gets no `visibilitychange` to start counting from.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') pauseLater()

    let skipsReplay = (topic: string) => Boolean(lastEventId && !resumingFromRender && !liveTopics.has(topic))
    let topics = fitInUrl(options.endpointUrl, allTopics, skipsReplay)
    let skipReplay = topics.filter(skipsReplay)
    let opened = false
    let url: string
    try {
      url = buildStreamUrl(options.endpointUrl, topics, lastEventId, skipReplay)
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
    activeTopicsKey = topicsKey(allTopics)
    setStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting')
    silenceMs = 0
    watch(connectTimeoutMs)
    if (topics.length < allTopics.length) {
      reportRejected({ topics: allTopics.slice(topics.length), reason: 'url_too_long', limit: MAX_URL_LENGTH })
    }

    let alive = () => {
      if (source === activeSource) watch(silenceMs)
    }
    source.addEventListener(LIVE_FRAME_EVENTS.heartbeat, alive)

    source.addEventListener('open', () => {
      if (source !== activeSource) return
      reconnectAttempt = 0
      opened = true
      resumingFromRender = false
      liveTopics = new Set(topics)
      // Silence is only measured once the server says how often it beats.
      watch(0)
      setStatus('open')
    })

    source.addEventListener(LIVE_FRAME_EVENTS.hello, (rawEvent) => {
      if (source !== activeSource) return
      let eventId = (rawEvent as MessageEvent).lastEventId?.trim() ?? ''
      if (shouldAdvanceEventId(lastEventId, eventId)) {
        lastEventId = eventId
      }
      let server: unknown
      let heartbeatMs: unknown
      try {
        let greeting = JSON.parse((rawEvent as MessageEvent).data)
        server = greeting?.protocol
        heartbeatMs = greeting?.heartbeatMs
      } catch {
        return
      }
      silenceMs = typeof heartbeatMs === 'number' && heartbeatMs > 0 ? heartbeatMs * SILENT_HEARTBEATS : 0
      alive()
      if (typeof server !== 'number' || server === LIVE_FRAME_PROTOCOL_VERSION) return
      // This page is older or newer than the server, so what it applied could be wrong.
      let detail = { client: LIVE_FRAME_PROTOCOL_VERSION, server }
      events.dispatchEvent(new CustomEvent('incompatible', { detail }))
      permanentlyClose()
      reportError(new Error(`Live frame protocol mismatch: client ${detail.client}, server ${server}`))
    })

    source.addEventListener(LIVE_FRAME_EVENTS.rejected, (rawEvent) => {
      if (source !== activeSource) return
      alive()
      let detail: LiveFrameRejectedPayload
      try {
        detail = JSON.parse((rawEvent as MessageEvent).data)
      } catch {
        return
      }
      if (!Array.isArray(detail?.topics)) return
      reportRejected(detail)
    })

    source.addEventListener(LIVE_FRAME_EVENTS.patch, (rawEvent) => {
      if (source !== activeSource) return
      alive()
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
        let replaces = patch.mode === 'replace' && Boolean(sub.element || sub.frame)
        if (replaces) {
          replaceSoon(sub, patch)
        } else {
          flushHeld(sub)
          applyPatch(sub, patch)
        }
      }
    })

    source.addEventListener(LIVE_FRAME_EVENTS.resync, (rawEvent) => {
      if (source !== activeSource) return
      alive()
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
        let onResync = sub.onResync
        let frame = sub.frame ?? sub.recoveryFrame
        if (onResync) {
          void Promise.resolve()
            .then(() => {
              if (closedPermanently || !subscriptions.has(sub)) return
              return onResync(resync)
            })
            .catch(reportError)
        } else if (frame) {
          recover(frame)
        } else {
          reportError(
            new Error(`Cannot recover "${sub.target}" after a resync: subscribe with a frame or onResync`),
          )
        }
      }
    })

    source.addEventListener(LIVE_FRAME_EVENTS.cursor, (rawEvent) => {
      if (source !== activeSource) return
      alive()
      let eventId = (rawEvent as MessageEvent).lastEventId?.trim() ?? ''
      if (shouldAdvanceEventId(lastEventId, eventId)) {
        lastEventId = eventId
      }
    })

    source.addEventListener('error', (errEvent) => {
      if (source !== activeSource) return
      // A native retry would reuse a URL that still skips replay, so open a new one instead.
      if (source.readyState === EVENT_SOURCE_CLOSED || (opened && skipReplay.length > 0)) {
        // Asked on the first failure and now and then, not to double the requests of a server in trouble.
        if (source.readyState === EVENT_SOURCE_CLOSED && reconnectAttempt % PROBE_EVERY_ATTEMPTS === 0) {
          void checkRefusal(url)
        }
        closeActiveSource()
        scheduleReconnect()
      } else {
        setStatus('reconnecting')
        // The browser is retrying by itself; do not let that attempt hang either.
        silenceMs = 0
        watch(connectTimeoutMs)
      }
      reportError(errEvent)
    })
  }

  function reconcileConnection(forceReopen = false): void {
    if (closedPermanently) return
    let topics = getTopics()
    if (topics.length === 0) {
      closeActiveSource()
      clearReconnectTimer()
      listenToPage(false)
      activeTopicsKey = ''
      lastEventId = null
      resumingFromRender = false
      liveTopics.clear()
      reconnectAttempt = 0
      setStatus('idle')
      return
    }

    let nextKey = topicsKey(topics)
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
        recoveryFrame: sub.recoveryFrame,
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
