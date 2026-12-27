import { isSafeHtml, type SafeHtml } from 'remix/html-template'

import {
  LIVE_FRAME_EVENTS,
  isLiveFrameMode,
  parseEventId,
  serializePatchPayload,
  serializeResyncPayload,
  validateTarget,
  validateTopic,
} from '../shared/index.ts'
import type { LiveFrameMode, LiveFramePatch } from '../shared/index.ts'
import { createMemoryPubSub, type LiveFramePubSub } from './pubsub.ts'
import { createSseStream, type SseEmitter } from './sse.ts'

/** Options for {@link createLiveFrameBroker}. */
export interface LiveFrameBrokerOptions {
  /** Transport used to publish and subscribe. Default: a new in-memory instance. */
  readonly pubSub?: LiveFramePubSub
  /** Heartbeat interval for streams that do not set one. Default `15000`; `null` or `0` disables it. */
  readonly defaultHeartbeatMs?: number | null
  /** `retry:` hint for streams that do not set one. Default `3000`; `null` omits it. */
  readonly defaultRetryMs?: number | null
  /** Clock in milliseconds. Default `Date.now`. */
  readonly now?: () => number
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
   * Opens an SSE byte stream for the given topics.
   *
   * @throws {RangeError} If `topics` is empty or a topic is invalid.
   */
  createStream(options: StreamSubscribeOptions): ReadableStream<Uint8Array>
  /**
   * Opens an SSE stream and wraps it in a `Response` with the correct headers. Uses `request.signal` for cleanup.
   *
   * @throws {RangeError} If `topics` is empty or a topic is invalid.
   */
  createResponse(request: Request, options: Omit<StreamSubscribeOptions, 'signal'>): Response
  /** Closes every open stream and the pub/sub transport. Later publishes reject. */
  close(): Promise<void>
}

const DEFAULT_HEARTBEAT_MS = 15_000
const DEFAULT_RETRY_MS = 3_000

function comparePatchOrder(a: LiveFramePatch, b: LiveFramePatch): number {
  let parsedA = parseEventId(a.id)
  let parsedB = parseEventId(b.id)
  if (parsedA && parsedB && parsedA.epoch === parsedB.epoch && parsedA.seq !== parsedB.seq) {
    return parsedA.seq - parsedB.seq
  }
  return a.timestamp - b.timestamp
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
  let activeEmitters = new Set<SseEmitter>()
  let activeCleanups = new Set<() => void>()
  let closed = false

  async function publishRaw(
    rawTopic: string,
    rawTarget: string,
    htmlString: string,
    publishOptions?: PublishOptions,
  ): Promise<LiveFramePatch> {
    if (closed) {
      throw new Error('LiveFrameBroker is closed')
    }
    let topic = validateTopic(rawTopic)
    let target = validateTarget(rawTarget)
    let mode = publishOptions?.mode ?? 'replace'
    if (!isLiveFrameMode(mode)) {
      throw new TypeError(`Invalid live frame mode: ${String(mode)}`)
    }

    return pubSub.publish(topic, {
      topic,
      target,
      mode,
      html: htmlString,
      timestamp: now(),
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

    let uniqueTopics = Array.from(new Set(streamOptions.topics.map(validateTopic)))
    if (uniqueTopics.length === 0) {
      throw new RangeError('At least one topic is required')
    }
    let retryMs =
      streamOptions.retryMs === undefined ? defaultRetryMs : streamOptions.retryMs
    let heartbeatIntervalMs =
      streamOptions.heartbeatIntervalMs === undefined
        ? defaultHeartbeatMs
        : streamOptions.heartbeatIntervalMs
    let lastEventId = streamOptions.lastEventId?.trim() || null

    return createSseStream({
      retryMs,
      heartbeatIntervalMs,
      signal: streamOptions.signal,
      now,
      async onStart(emit) {
        if (closed) {
          emit.close()
          return
        }

        let replaying = lastEventId !== null && typeof pubSub.replaySince === 'function'
        let buffered: LiveFramePatch[] = []
        let replaySentIds: Set<string> | null = replaying ? new Set<string>() : null
        let unsubscribers: Array<() => void> = []
        let cleanedUp = false

        function cleanup(): void {
          if (cleanedUp) return
          cleanedUp = true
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
          replaySentIds = null
        }

        function emitPatch(patch: LiveFramePatch): void {
          if (emit.closed || cleanedUp) return
          if (replaySentIds) {
            if (replaySentIds.has(patch.id)) return
            replaySentIds.add(patch.id)
          }
          emit.event({
            id: patch.id,
            event: LIVE_FRAME_EVENTS.patch,
            data: serializePatchPayload(patch),
          })
        }

        activeEmitters.add(emit)
        activeCleanups.add(cleanup)
        emit.onClose?.(cleanup)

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
            for (let topic of uniqueTopics) {
              if (emit.closed || cleanedUp) break
              let replay = await pubSub.replaySince(topic, lastEventId)
              if (emit.closed || cleanedUp) break

              if (replay.status === 'expired') {
                emit.event({
                  event: LIVE_FRAME_EVENTS.resync,
                  data: serializeResyncPayload({
                    topic,
                    reason: replay.reason ?? 'history_expired',
                  }),
                })
              } else {
                replayedPatches.push(...replay.patches)
              }
            }

            if (!emit.closed && !cleanedUp) {
              replayedPatches.sort(comparePatchOrder)
              for (let patch of replayedPatches) {
                emitPatch(patch)
              }

              replaying = false
              buffered.sort(comparePatchOrder)
              for (let patch of buffered) {
                emitPatch(patch)
              }
            }
            buffered = []
            replaySentIds = null
          }
        } catch (error) {
          cleanup()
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

    createStream,

    createResponse(request, responseOptions) {
      let stream = createStream({
        ...responseOptions,
        signal: request.signal,
      })

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      })
    },

    async close() {
      if (closed) return
      closed = true
      for (let emitter of Array.from(activeEmitters)) {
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
