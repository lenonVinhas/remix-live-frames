import { isSafeHtml, type SafeHtml } from 'remix/html-template'

import {
  LIVE_FRAME_EVENTS,
  LIVE_FRAME_PROTOCOL_VERSION,
  isLiveFrameMode,
  parseEventId,
  serializePatchPayload,
  serializeResyncPayload,
  validateTarget,
  validateTopic,
} from '../shared/index.ts'
import type {
  LiveFrameMode,
  LiveFramePatch,
  LiveFrameRejectedPayload,
  LiveFrameResyncPayload,
} from '../shared/index.ts'
import { createMemoryPubSub, type LiveFramePubSub } from './pubsub.ts'
import { createSseStream, type SseEmitter } from './sse.ts'

/** Options for {@link createLiveFrameBroker}. */
export interface LiveFrameBrokerOptions {
  /** Transport used to publish and subscribe. Default: a new in-memory instance. */
  readonly pubSub?: LiveFramePubSub
  /** Heartbeat interval for streams that do not set one. Default `8000`; `null` or `0` disables it. */
  readonly defaultHeartbeatMs?: number | null
  /** `retry:` hint for streams that do not set one. Default `3000`; `null` omits it. */
  readonly defaultRetryMs?: number | null
  /** Bytes each stream may leave unread, not counting replay, before it is dropped. Default `1048576`; `null` removes the limit. */
  readonly maxBufferedBytes?: number | null
  /** Time a stream over `maxBufferedBytes` has to read that backlog before it is dropped. Default `5000`. */
  readonly slowConsumerGraceMs?: number
  /** Most streams this instance holds at once. Default `10000`; `null` removes the limit. */
  readonly maxConnections?: number | null
  /** Most streams of one `key` (a user, usually) on this instance. Default `32`; `null` removes the limit. */
  readonly maxConnectionsPerKey?: number | null
  /** Largest HTML of one patch, in bytes of UTF-8. Default `262144`; `null` removes the limit. */
  readonly maxPatchBytes?: number | null
  /** Each stream's `retry:` hint is drawn between the value and `1 + retryJitterRatio` times it, so that clients cut at once do not return at once. Default `1`; `0` disables it. */
  readonly retryJitterRatio?: number
  /** Random source in `[0, 1]` for the `retry:` hint. Default `Math.random`. */
  readonly random?: () => number
  /** Called as streams come and go, are refused or fail. For logs and metrics; what it throws is ignored. */
  readonly onEvent?: (event: LiveFrameBrokerEvent) => void
  /** Clock in milliseconds. Default `Date.now`. */
  readonly now?: () => number
}

/** Why a stream ended: the client went away, was too slow, was disconnected, the broker closed, or the transport failed. */
export type LiveFrameDisconnectReason = 'closed' | 'slow_consumer' | 'revoked' | 'shutdown' | 'error'

/** What {@link LiveFrameBrokerOptions.onEvent} receives. `connections` counts the streams open on this instance afterwards. */
export type LiveFrameBrokerEvent = {
  /** The stream's `key`, if it has one. */
  readonly key: string | undefined
  /** The stream's topics. */
  readonly topics: readonly string[]
} & (
  | {
      /** A stream opened. */
      readonly type: 'connect'
      /** Streams now open on this instance. */
      readonly connections: number
    }
  | {
      /** A stream ended. */
      readonly type: 'disconnect'
      /** Streams now open on this instance. */
      readonly connections: number
      /** Why it ended. */
      readonly reason: LiveFrameDisconnectReason
      /** How long it was open, in milliseconds. */
      readonly durationMs: number
    }
  | {
      /** A connection limit kept a stream from opening. */
      readonly type: 'refused'
      /** Streams open on this instance. */
      readonly connections: number
      /** Which limit. */
      readonly scope: 'total' | 'key'
    }
  | {
      /** The transport failed while opening a stream. */
      readonly type: 'error'
      /** What it threw. */
      readonly error: unknown
    }
)

/** Thrown by {@link LiveFrameBroker.createStream} when a connection limit is reached. */
export class LiveFrameLimitError extends Error {
  /** Which limit: the instance's `maxConnections` or `maxConnectionsPerKey`. */
  readonly scope: 'total' | 'key'

  constructor(scope: 'total' | 'key') {
    super(scope === 'total' ? 'Too many live frame connections' : 'Too many live frame connections for this key')
    this.name = 'LiveFrameLimitError'
    this.scope = scope
  }
}

/** Options for publishing a patch. */
export interface PublishOptions {
  /** How the client applies the HTML. Default `replace`. */
  readonly mode?: LiveFrameMode
}

/** Options for opening an SSE stream from the broker. */
export interface StreamSubscribeOptions {
  /** Topics to subscribe to. Must contain at least one. */
  readonly topics: readonly string[]
  /** Resume point. Missed patches are replayed, or `live-frame:resync` is sent if replay is impossible. */
  readonly lastEventId?: string | null
  /** Topics in `topics` that the client has just subscribed to: they get no replay, only live patches. */
  readonly skipReplayTopics?: readonly string[]
  /** Topics asked for that this stream does not serve, told to the client. */
  readonly rejected?: LiveFrameRejectedPayload
  /** Who the stream belongs to, usually a user ID. Used by `maxConnectionsPerKey` and {@link LiveFrameBroker.disconnect}. */
  readonly key?: string
  /** Overrides the broker default heartbeat. */
  readonly heartbeatIntervalMs?: number | null
  /** Overrides the broker default `retry:` hint. */
  readonly retryMs?: number | null
  /** Aborting closes the stream and unsubscribes from every topic. */
  readonly signal?: AbortSignal
}

/** Publishes HTML patches and serves them as SSE streams. */
export interface LiveFrameBroker {
  /**
   * Publishes escaped HTML. Pass content built with the `html` tag from `remix/html-template`, which escapes interpolated values.
   *
   * @throws {RangeError} If `topic` or `target` is invalid.
   * @throws {Error} If the broker is closed.
   */
  publishHtml(
    topic: string,
    target: string,
    content: SafeHtml,
    options?: PublishOptions,
  ): Promise<LiveFramePatch>

  /**
   * Publishes a raw HTML string without escaping.
   *
   * **Security:** only use it with trusted or already-sanitized markup. The client sanitizer still runs by default, but it is a last line of defence.
   *
   * @throws {RangeError} If `topic` or `target` is invalid.
   * @throws {Error} If the broker is closed.
   */
  publishUnsafeHtml(
    topic: string,
    target: string,
    rawHtml: string,
    options?: PublishOptions,
  ): Promise<LiveFramePatch>

  /**
   * Publishes what the server's renderer produced, to replace a `<Frame>` with, so that its `clientEntry`
   * components hydrate. Render it as you render the route of a frame.
   *
   * **Security:** the client applies it without sanitizing, and it tells the browser which modules to load.
   * Never pass a string that a user wrote or that you assembled by hand.
   *
   * Only subscriptions with a frame handle (`connectLiveFrame`, or `subscribe({ frame })`) apply it this way;
   * anywhere else it is sanitized like any other HTML.
   *
   * @throws {RangeError} If `topic` or `target` is invalid, or the HTML is larger than `maxPatchBytes`.
   * @throws {Error} If the broker is closed.
   */
  publishRendered(topic: string, target: string, renderedHtml: string): Promise<LiveFramePatch>

  /**
   * The position of the stream right now. Put it in the page and pass it to the client as `initialEventId`,
   * so that the first connection receives what was published while the page was loading.
   *
   * Call it **before** reading the data you render: a change in between is then sent twice instead of lost.
   *
   * @returns `null` if the transport cannot replay.
   */
  cursor(): Promise<string | null>

  /**
   * Opens an SSE byte stream for the given topics.
   *
   * @throws {RangeError} If `topics` is empty or a topic is invalid.
   * @throws {LiveFrameLimitError} If a connection limit is reached.
   */
  createStream(options: StreamSubscribeOptions): ReadableStream<Uint8Array>
  /**
   * Opens an SSE stream and wraps it in a `Response` with the correct headers. Uses `request.signal` for cleanup.
   * At a connection limit it answers `429` (per key) or `503` (total) with `Retry-After`.
   *
   * @throws {RangeError} If `topics` is empty or a topic is invalid.
   */
  createResponse(request: Request, options: Omit<StreamSubscribeOptions, 'signal'>): Response
  /**
   * Ends every stream opened with this `key`, on all instances sharing the transport. The browser reconnects, so
   * `authorize` must already refuse what was revoked.
   */
  disconnect(key: string): Promise<void>
  /** Streams open on this instance, for a metrics gauge. */
  getConnectionCount(): number
  /** Closes every open stream and the pub/sub transport. Later publishes reject. */
  close(): Promise<void>
}

// Below the 10 seconds of silence after which Bun.serve closes a connection.
const DEFAULT_HEARTBEAT_MS = 8_000
const DEFAULT_RETRY_MS = 3_000
const DEFAULT_MAX_CONNECTIONS = 10_000
const DEFAULT_MAX_CONNECTIONS_PER_KEY = 32
const DEFAULT_MAX_PATCH_BYTES = 256 * 1024
// How instances tell each other to end streams. Clients and publishers cannot use it.
const CONTROL_TOPIC = 'live-frame:control'

/** A topic of the application: valid, and not the one the broker keeps for itself. */
export function validatePublicTopic(rawTopic: string): string {
  let topic = validateTopic(rawTopic)
  if (topic === CONTROL_TOPIC) {
    throw new RangeError(`Topic "${CONTROL_TOPIC}" is reserved`)
  }
  return topic
}

function comparePatchOrder(a: LiveFramePatch, b: LiveFramePatch): number {
  let parsedA = parseEventId(a.id)
  let parsedB = parseEventId(b.id)
  if (parsedA && parsedB && parsedA.epoch === parsedB.epoch && parsedA.seq !== parsedB.seq) {
    return parsedA.seq - parsedB.seq
  }
  return a.timestamp - b.timestamp
}

function seqOf(id: string | undefined): number {
  return (id && parseEventId(id)?.seq) || 0
}

/**
 * Creates a broker. There is no global instance: create one per application and pass it to {@link liveFramesMiddleware}.
 *
 * @example
 * ```ts
 * let broker = createLiveFrameBroker({ defaultHeartbeatMs: 20_000 })
 * ```
 */
export function createLiveFrameBroker(options?: LiveFrameBrokerOptions): LiveFrameBroker {
  let pubSub = options?.pubSub ?? createMemoryPubSub()
  let defaultHeartbeatMs =
    options?.defaultHeartbeatMs === undefined ? DEFAULT_HEARTBEAT_MS : options.defaultHeartbeatMs
  let defaultRetryMs =
    options?.defaultRetryMs === undefined ? DEFAULT_RETRY_MS : options.defaultRetryMs
  let now = options?.now ?? Date.now
  // Each open stream and its topics.
  let activeEmitters = new Map<SseEmitter, readonly string[]>()
  let activeCleanups = new Set<(why?: LiveFrameDisconnectReason) => void>()
  let closed = false
  let limit = (value: number | null | undefined, fallback: number) =>
    value === undefined ? fallback : (value ?? Number.POSITIVE_INFINITY)
  let maxConnections = limit(options?.maxConnections, DEFAULT_MAX_CONNECTIONS)
  let maxConnectionsPerKey = limit(options?.maxConnectionsPerKey, DEFAULT_MAX_CONNECTIONS_PER_KEY)
  let maxPatchBytes = limit(options?.maxPatchBytes, DEFAULT_MAX_PATCH_BYTES)
  let retryJitterRatio = options?.retryJitterRatio ?? 1
  let random = options?.random ?? Math.random
  let keyed = new Map<string, Set<SseEmitter>>()
  let stopControl: (() => void) | undefined
  let revoked = new WeakSet<SseEmitter>()

  function notify(event: LiveFrameBrokerEvent): void {
    try {
      options?.onEvent?.(event)
    } catch {
      // A failing logger must not end streams.
    }
  }

  // Listens for disconnections only while there is a stream that one could end.
  function track(key: string, emit: SseEmitter): () => void {
    stopControl ??= pubSub.subscribe(CONTROL_TOPIC, (patch) => {
      for (let emitter of Array.from(keyed.get(patch.html) ?? [])) {
        revoked.add(emitter)
        emitter.close()
      }
    })
    let emitters = keyed.get(key) ?? new Set()
    keyed.set(key, emitters.add(emit))
    return () => {
      emitters.delete(emit)
      if (emitters.size === 0 && keyed.get(key) === emitters) keyed.delete(key)
      if (keyed.size === 0) {
        stopControl?.()
        stopControl = undefined
      }
    }
  }

  // What was lost cannot be replayed to streams that are open, so their pages have to fetch it again.
  async function handleGap(lost?: string): Promise<void> {
    // The ID keeps a later reconnection from replaying, on top of the refreshed page, what was lost.
    // A transport that has just come back may need a moment before it can give one.
    let id: string | undefined
    for (let attempt = 1; !closed; attempt++) {
      try {
        id = (await pubSub.currentEventId?.()) ?? undefined
        break
      } catch (error) {
        if (attempt === 5) {
          notify({ type: 'error', key: undefined, topics: lost ? [lost] : [], error })
          break
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 100))
      }
    }
    for (let [emit, topics] of activeEmitters) {
      for (let topic of topics) {
        if (lost !== undefined && topic !== lost) continue
        emit.event({
          id,
          event: LIVE_FRAME_EVENTS.resync,
          data: serializeResyncPayload({ topic, reason: 'transport_gap' }),
        })
      }
    }
  }
  let stopGap = pubSub.onGap?.((topic) => void handleGap(topic))

  async function publishRaw(
    rawTopic: string,
    rawTarget: string,
    htmlString: string,
    publishOptions?: PublishOptions,
    rendered?: boolean,
  ): Promise<LiveFramePatch> {
    if (closed) {
      throw new Error('LiveFrameBroker is closed')
    }
    let topic = validatePublicTopic(rawTopic)
    let target = validateTarget(rawTarget)
    let mode = publishOptions?.mode ?? 'replace'
    if (!isLiveFrameMode(mode)) {
      throw new TypeError(`Invalid live frame mode: ${String(mode)}`)
    }

    // UTF-8 takes at most three bytes per UTF-16 unit, so short strings need no encoding.
    if (htmlString.length * 3 > maxPatchBytes && new TextEncoder().encode(htmlString).byteLength > maxPatchBytes) {
      throw new RangeError(`Patch HTML is larger than maxPatchBytes (${maxPatchBytes})`)
    }

    return pubSub.publish(topic, {
      topic,
      target,
      mode,
      html: htmlString,
      timestamp: now(),
      ...(rendered ? { rendered } : {}),
    })
  }

  function createStream(streamOptions: StreamSubscribeOptions): ReadableStream<Uint8Array> {
    if (closed) {
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close()
        },
      })
    }

    let uniqueTopics = Array.from(new Set(streamOptions.topics.map(validatePublicTopic)))
    if (uniqueTopics.length === 0) {
      throw new RangeError('At least one topic is required')
    }
    let retryMs =
      streamOptions.retryMs === undefined ? defaultRetryMs : streamOptions.retryMs
    let key = streamOptions.key
    let refuse = (scope: 'total' | 'key') => {
      notify({ type: 'refused', key, topics: uniqueTopics, connections: activeEmitters.size, scope })
      return new LiveFrameLimitError(scope)
    }
    if (activeEmitters.size >= maxConnections) throw refuse('total')
    if (key !== undefined && (keyed.get(key)?.size ?? 0) >= maxConnectionsPerKey) throw refuse('key')
    if (retryMs !== null && retryMs > 0) retryMs = Math.round(retryMs * (1 + random() * retryJitterRatio))
    let heartbeatIntervalMs =
      streamOptions.heartbeatIntervalMs === undefined
        ? defaultHeartbeatMs
        : streamOptions.heartbeatIntervalMs
    let lastEventId = streamOptions.lastEventId?.trim() || null

    let skipReplay = new Set((streamOptions.skipReplayTopics ?? []).map((topic) => topic.trim()))

    return createSseStream({
      retryMs,
      heartbeatIntervalMs,
      heartbeatEvent: LIVE_FRAME_EVENTS.heartbeat,
      maxBufferedBytes: options?.maxBufferedBytes,
      slowConsumerGraceMs: options?.slowConsumerGraceMs,
      signal: streamOptions.signal,
      now,
      async onStart(emit) {
        if (closed) {
          emit.close()
          return
        }

        let replaying = lastEventId !== null && typeof pubSub.replaySince === 'function'
        let buffered: LiveFramePatch[] = []
        // Kept for the life of the stream: over a network, the live delivery of a replayed patch can
        // arrive after the replay is over. It holds at most what the history holds.
        let replayedIds: Set<string> | null = replaying ? new Set<string>() : null
        let unsubscribers: Array<() => void> = []
        let cleanedUp = false
        let untrack: (() => void) | undefined

        let openedAt = now()

        function cleanup(why?: LiveFrameDisconnectReason): void {
          if (cleanedUp) return
          cleanedUp = true
          untrack?.()
          activeEmitters.delete(emit)
          activeCleanups.delete(cleanup)
          for (let unsub of unsubscribers) {
            try {
              unsub()
            } catch {
              // Ignore individual unsubscribe errors during teardown.
            }
          }
          unsubscribers = []
          buffered = []
          replayedIds = null
          let reason = why ?? (revoked.has(emit) ? 'revoked' : closed ? 'shutdown' : 'closed')
          notify({
            type: 'disconnect',
            key,
            topics: uniqueTopics,
            connections: activeEmitters.size,
            reason,
            durationMs: now() - openedAt,
          })
        }

        function emitPatch(patch: LiveFramePatch): void {
          if (emit.closed || cleanedUp) return
          if (replayedIds?.has(patch.id)) return
          emit.event({
            id: patch.id,
            event: LIVE_FRAME_EVENTS.patch,
            data: serializePatchPayload(patch),
          })
        }

        // A new page gets somewhere to resume from before it has received anything.
        // Asked before subscribing, in the same tick, so that nothing falls between the two.
        let pendingId: Promise<string | null> | undefined
        let greet = (id?: string) => {
          emit.event({
            id,
            event: LIVE_FRAME_EVENTS.hello,
            data: JSON.stringify({ protocol: LIVE_FRAME_PROTOCOL_VERSION, heartbeatMs: heartbeatIntervalMs }),
          })
          if (streamOptions.rejected) {
            emit.event({ event: LIVE_FRAME_EVENTS.rejected, data: JSON.stringify(streamOptions.rejected) })
          }
        }
        let current: string | null | Promise<string | null> = null
        try {
          if (!lastEventId) current = pubSub.currentEventId?.() ?? null
        } catch (error) {
          notify({ type: 'error', key, topics: uniqueTopics, error })
        }
        if (current && typeof current !== 'string') {
          pendingId = current
          replaying = true
        } else {
          greet(current ?? undefined)
        }
        activeEmitters.set(emit, uniqueTopics)
        if (key !== undefined) untrack = track(key, emit)
        activeCleanups.add(cleanup)
        emit.onClose?.(cleanup)
        notify({ type: 'connect', key, topics: uniqueTopics, connections: activeEmitters.size })

        try {
          for (let topic of uniqueTopics) {
            let unsub = pubSub.subscribe(
              topic,
              (patch) => {
                if (emit.closed || cleanedUp) return
                if (replaying) {
                  buffered.push(patch)
                } else {
                  emitPatch(patch)
                }
              },
              streamOptions.signal,
            )
            unsubscribers.push(unsub)
          }

          if (replaying && lastEventId && pubSub.replaySince) {
            let replayedPatches: LiveFramePatch[] = []
            let resyncs: LiveFrameResyncPayload[] = []
            // Highest ID the client must move past although no patch is sent for it.
            let cursor: string | undefined
            let advance = (id: string | undefined) => {
              if (id && (cursor === undefined || seqOf(id) > seqOf(cursor))) cursor = id
            }
            for (let topic of uniqueTopics) {
              if (emit.closed || cleanedUp) break
              let replay = await pubSub.replaySince(topic, lastEventId)
              if (emit.closed || cleanedUp) break

              if (replay.status === 'expired') {
                advance(replay.lastEventId)
                if (!skipReplay.has(topic)) {
                  resyncs.push({ topic, reason: replay.reason ?? 'history_expired' })
                }
              } else if (skipReplay.has(topic)) {
                for (let patch of replay.patches) advance(patch.id)
              } else {
                replayedPatches.push(...replay.patches)
              }
            }

            if (!emit.closed && !cleanedUp) {
              replayedPatches.sort(comparePatchOrder)
              for (let patch of replayedPatches) {
                emitPatch(patch)
                replayedIds?.add(patch.id)
                emit.exemptQueued?.()
              }

              // Sent after the patches so an older ID never follows a newer one on the wire.
              let lastSent = replayedPatches.at(-1)?.id
              let id = cursor && (!lastSent || seqOf(cursor) > seqOf(lastSent) || resyncs.length > 0) ? cursor : undefined
              for (let resync of resyncs) {
                emit.event({ id, event: LIVE_FRAME_EVENTS.resync, data: serializeResyncPayload(resync) })
              }
              if (id && resyncs.length === 0) {
                emit.event({ id, event: LIVE_FRAME_EVENTS.cursor, data: '{}' })
              }

              replaying = false
              buffered.sort(comparePatchOrder)
              for (let patch of buffered) {
                emitPatch(patch)
                emit.exemptQueued?.()
              }
            }
            buffered = []
            // Replay is bounded by the history size and must not count against the client.
            emit.exemptQueued?.()
          } else if (lastEventId) {
            // The client is coming back and this transport cannot say what it missed.
            for (let topic of uniqueTopics) {
              if (skipReplay.has(topic)) continue
              emit.event({
                event: LIVE_FRAME_EVENTS.resync,
                data: serializeResyncPayload({ topic, reason: 'history_expired' }),
              })
            }
          } else if (pendingId) {
            let id = await pendingId.catch((error) => void notify({ type: 'error', key, topics: uniqueTopics, error }))
            if (!emit.closed && !cleanedUp) {
              greet(id ?? undefined)
              replaying = false
              for (let patch of buffered) emitPatch(patch)
              buffered = []
            }
          }
        } catch (error) {
          notify({ type: 'error', key, topics: uniqueTopics, error })
          cleanup('error')
          throw error
        }

        return cleanup
      },
    })
  }

  return {
    publishHtml(topic, target, content, publishOptions) {
      if (!isSafeHtml(content)) {
        throw new TypeError(
          'publishHtml() requires a SafeHtml value created with html`` from remix/html-template. Use publishUnsafeHtml() explicitly for raw HTML strings.',
        )
      }
      return publishRaw(topic, target, String(content), publishOptions)
    },

    publishUnsafeHtml(topic, target, rawHtml, publishOptions) {
      if (typeof rawHtml !== 'string') {
        throw new TypeError('publishUnsafeHtml() requires a string HTML value')
      }
      return publishRaw(topic, target, rawHtml, publishOptions)
    },

    publishRendered(topic, target, renderedHtml) {
      if (typeof renderedHtml !== 'string') {
        throw new TypeError('publishRendered() requires a string HTML value')
      }
      return publishRaw(topic, target, renderedHtml, { mode: 'replace' }, true)
    },

    async cursor() {
      return (await pubSub.currentEventId?.()) ?? null
    },

    createStream,

    createResponse(request, responseOptions) {
      let stream: ReadableStream<Uint8Array>
      try {
        stream = createStream({ ...responseOptions, signal: request.signal })
      } catch (error) {
        if (!(error instanceof LiveFrameLimitError)) throw error
        return new Response(error.message, {
          status: error.scope === 'key' ? 429 : 503,
          headers: { 'Retry-After': '10' },
        })
      }

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      })
    },

    getConnectionCount() {
      return activeEmitters.size
    },

    async disconnect(key) {
      if (closed) return
      await pubSub.publish(CONTROL_TOPIC, {
        topic: CONTROL_TOPIC,
        target: 'disconnect',
        mode: 'replace',
        html: key,
        timestamp: now(),
      })
    },

    async close() {
      if (closed) return
      closed = true
      stopGap?.()
      for (let emitter of Array.from(activeEmitters.keys())) {
        emitter.close()
      }
      for (let cleanup of Array.from(activeCleanups)) {
        cleanup()
      }
      activeEmitters.clear()
      activeCleanups.clear()
      await pubSub.close?.()
    },
  }
}
