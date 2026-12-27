const encoder = new TextEncoder()
const LINE_BREAK_PATTERN = /\r\n|\r|\n/
const SINGLE_LINE_STRIP_PATTERN = /[\r\n]/g
const DEFAULT_MAX_BUFFERED_BYTES = 1_048_576
const DEFAULT_SLOW_CONSUMER_GRACE_MS = 5_000

/** Fields of a single SSE message. */
export interface SseEventInput {
  /** Event ID (`id:`). Line breaks are stripped. */
  readonly id?: string
  /** Event name (`event:`). Line breaks are stripped. */
  readonly event?: string
  /** Reconnection delay hint in milliseconds (`retry:`). Ignored if negative or non-finite. */
  readonly retry?: number
  /** Message body. Multi-line values are split into several `data:` lines. */
  readonly data: string
}

/** Handle given to `onStart` for writing to an open SSE stream. All methods are no-ops after the stream closes. */
export interface SseEmitter {
  /** Whether the stream has been closed. */
  readonly closed: boolean
  /** Writes an SSE message. */
  event(input: SseEventInput): void
  /** Writes an SSE comment line (ignored by `EventSource`, useful as a keep-alive). */
  comment(text: string): void
  /** Closes the stream and runs cleanup. */
  close(): void
  /** Stops counting what is already queued towards `maxBufferedBytes`. Call it after a bounded initial burst. */
  exemptQueued?(): void
  /** Registers a listener invoked once when the stream closes, with `'slow_consumer'` if that is why. */
  onClose?(listener: (reason?: 'slow_consumer') => void): void
}

/** Options for {@link createSseStream}. */
export interface CreateSseStreamOptions {
  /** Initial `retry:` directive in milliseconds. `null` or `undefined` omits it. */
  readonly retryMs?: number | null
  /** Interval between `: heartbeat <timestamp>` comments. `null`, `undefined` or `0` disables heartbeats. */
  readonly heartbeatIntervalMs?: number | null
  /** Sends each heartbeat as an event of this name, which page code can see, instead of as a comment. */
  readonly heartbeatEvent?: string
  /** Bytes a consumer may leave unread before the stream is errored and cleaned up. Default `1048576`; `null` removes the limit. */
  readonly maxBufferedBytes?: number | null
  /** Time a consumer that is over `maxBufferedBytes` has to read what was queued then, so that a burst does not count as slowness. Default `5000`. */
  readonly slowConsumerGraceMs?: number
  /** Aborting this signal closes the stream and runs cleanup. Pass `request.signal`. */
  readonly signal?: AbortSignal
  /** Clock used for heartbeat timestamps. Default `Date.now`. */
  readonly now?: () => number
  /** Called once when the stream opens. May return a cleanup function (or a promise of one) that runs exactly once when the stream closes. */
  readonly onStart?: (
    emit: SseEmitter,
  ) => void | (() => void) | Promise<void | (() => void)>
}

function sanitizeSingleLine(value: string): string {
  return value.replace(SINGLE_LINE_STRIP_PATTERN, '')
}

/**
 * Formats an SSE message, terminated by a blank line.
 *
 * @example
 * ```ts
 * formatSseEvent({ id: '1-1', event: 'live-frame:patch', data: '{}' })
 * // 'id: 1-1\nevent: live-frame:patch\ndata: {}\n\n'
 * ```
 */
export function formatSseEvent(input: SseEventInput): string {
  let lines: string[] = []

  if (input.id !== undefined) {
    lines.push(`id: ${sanitizeSingleLine(input.id)}`)
  }
  if (input.event !== undefined) {
    lines.push(`event: ${sanitizeSingleLine(input.event)}`)
  }
  if (typeof input.retry === 'number' && Number.isFinite(input.retry) && input.retry >= 0) {
    lines.push(`retry: ${Math.floor(input.retry)}`)
  }

  let dataLines = input.data.split(LINE_BREAK_PATTERN)
  for (let line of dataLines) {
    lines.push(`data: ${line}`)
  }

  return `${lines.join('\n')}\n\n`
}

/** Formats an SSE comment, terminated by a blank line. Multi-line input becomes several comment lines. */
export function formatSseComment(comment: string): string {
  let lines = comment.split(LINE_BREAK_PATTERN).map((line) => `: ${line}`)
  return `${lines.join('\n')}\n\n`
}

/**
 * Creates a `ReadableStream` of SSE bytes with heartbeat and deterministic cleanup.
 *
 * The stream closes, clears its heartbeat timer and runs the cleanup returned by `onStart` when the consumer cancels it or `signal` aborts.
 *
 * @param options - See {@link CreateSseStreamOptions}.
 */
export function createSseStream(options: CreateSseStreamOptions = {}): ReadableStream<Uint8Array> {
  let { retryMs, heartbeatIntervalMs, signal, onStart } = options
  let now = options.now ?? Date.now
  let maxBufferedBytes =
    options.maxBufferedBytes === undefined
      ? DEFAULT_MAX_BUFFERED_BYTES
      : (options.maxBufferedBytes ?? Number.POSITIVE_INFINITY)
  // Bytes written since the last exemption. The queue is FIFO, so this caps how much of it counts.
  let countedBytes = 0
  let writtenBytes = 0
  let graceMs = options.slowConsumerGraceMs ?? DEFAULT_SLOW_CONSUMER_GRACE_MS
  let graceTimer: ReturnType<typeof setTimeout> | undefined

  let closed = false
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined
  let cleanupFn: (() => void) | undefined
  let closeListeners = new Set<(reason?: 'slow_consumer') => void>()
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined

  function teardown(closeController: boolean, reason?: 'slow_consumer'): void {
    if (closed) return
    closed = true

    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = undefined
    }

    disarmGrace()
    signal?.removeEventListener('abort', handleAbort)

    for (let listener of Array.from(closeListeners)) {
      try {
        listener(reason)
      } catch {
        // Ignore close listener errors during teardown.
      }
    }
    closeListeners.clear()

    let cleanup = cleanupFn
    cleanupFn = undefined
    if (cleanup) {
      try {
        cleanup()
      } catch {
        // Ignore cleanup errors during stream teardown to guarantee deterministic release.
      }
    }

    if (closeController && streamController) {
      let controller = streamController
      streamController = undefined
      try {
        controller.close()
      } catch {
        // Stream may already be closed or cancelled.
      }
    } else {
      streamController = undefined
    }
  }

  function queuedBytes(): number {
    return -(streamController?.desiredSize ?? 0)
  }

  function disarmGrace(): void {
    clearTimeout(graceTimer)
    graceTimer = undefined
  }

  // The queue is FIFO: the consumer caught up if it has read everything written before `mark`.
  function armGrace(): void {
    if (graceTimer !== undefined) return
    let mark = writtenBytes
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      let controller = streamController
      if (closed || !controller || writtenBytes - queuedBytes() >= mark) return
      teardown(false, 'slow_consumer')
      // Erroring, unlike closing, discards the queue. The client reconnects and resumes.
      controller.error(new Error('SSE consumer is too slow: maxBufferedBytes exceeded'))
    }, graceMs)
  }

  function handleAbort(): void {
    teardown(true)
  }

  function enqueueText(text: string): void {
    if (closed || !streamController) return
    // Checked before writing, so a single message larger than the limit does not count.
    if (Math.min(queuedBytes(), countedBytes) > maxBufferedBytes) armGrace()
    try {
      let chunk = encoder.encode(text)
      countedBytes += chunk.byteLength
      writtenBytes += chunk.byteLength
      streamController.enqueue(chunk)
    } catch {
      teardown(false)
    }
  }

  let emitter: SseEmitter = {
    get closed() {
      return closed
    },
    event(input) {
      enqueueText(formatSseEvent(input))
    },
    comment(text) {
      enqueueText(formatSseComment(text))
    },
    close() {
      teardown(true)
    },
    exemptQueued() {
      countedBytes = 0
      disarmGrace()
    },
    onClose(listener) {
      if (closed) {
        try {
          listener()
        } catch {
          // Ignore close listener errors.
        }
      } else {
        closeListeners.add(listener)
      }
    },
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller

      if (signal?.aborted) {
        teardown(true)
        return
      }

      signal?.addEventListener('abort', handleAbort, { once: true })

      if (typeof retryMs === 'number' && Number.isFinite(retryMs) && retryMs >= 0) {
        enqueueText(`retry: ${Math.floor(retryMs)}\n\n`)
      }

      if (
        typeof heartbeatIntervalMs === 'number' &&
        Number.isFinite(heartbeatIntervalMs) &&
        heartbeatIntervalMs > 0
      ) {
        heartbeatTimer = setInterval(() => {
          enqueueText(
            options.heartbeatEvent
              ? formatSseEvent({ event: options.heartbeatEvent, data: String(now()) })
              : formatSseComment(`heartbeat ${now()}`),
          )
        }, heartbeatIntervalMs)
      }

      if (onStart) {
        try {
          let result = onStart(emitter)
          if (typeof result === 'function') {
            if (closed) {
              result()
            } else {
              cleanupFn = result
            }
          } else if (result && typeof (result as Promise<unknown>).then === 'function') {
            void Promise.resolve(result).then(
              (resolvedCleanup) => {
                if (typeof resolvedCleanup === 'function') {
                  if (closed) {
                    try {
                      resolvedCleanup()
                    } catch {
                      // Ignore post-close cleanup errors to prevent unhandled rejections.
                    }
                  } else {
                    cleanupFn = resolvedCleanup
                  }
                }
              },
              () => {
                teardown(true)
              },
            )
          }
        } catch {
          teardown(true)
        }
      }
    },
    cancel() {
      teardown(false)
    },
  }, { highWaterMark: 0, size: (chunk) => chunk?.byteLength ?? 0 })
}
