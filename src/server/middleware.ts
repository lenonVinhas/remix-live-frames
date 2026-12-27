import {
  createContextKey,
  type Middleware,
  type RequestContext,
  type RequestHandler,
} from 'remix/router'

import {
  LIVE_FRAME_HEADER_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_TOPIC,
  validateTopic,
} from '../shared/index.ts'
import type { LiveFrameBroker } from './broker.ts'

/** Context key under which {@link liveFramesMiddleware} stores the broker. Read it with `context.get(LiveFramesKey)` or `context.liveFrames`. */
export const LiveFramesKey: {
  /** Value returned when no broker has been installed on the context. */
  defaultValue?: LiveFrameBroker
} = createContextKey<LiveFrameBroker>()

/**
 * Router middleware that exposes the broker as `context.liveFrames`.
 *
 * @param broker - The broker to expose.
 */
export function liveFramesMiddleware(broker: LiveFrameBroker): Middleware<{
  /** Context key holding the broker. */
  key: typeof LiveFramesKey
  /** The broker instance. */
  value: LiveFrameBroker
  /** Context property name, i.e. `context.liveFrames`. */
  property: 'liveFrames'
}> {
  return (context, next) => {
    context.set(LiveFramesKey, broker, { property: 'liveFrames' })
    return next()
  }
}

/** Options for {@link createLiveFramesHandler}. */
export interface LiveFramesHandlerOptions {
  /** Maximum distinct topics per connection. Default `32`. */
  readonly maxTopics?: number
  /** Overrides the broker heartbeat for this endpoint. */
  readonly heartbeatIntervalMs?: number | null
  /** Overrides the broker `retry:` hint for this endpoint. */
  readonly retryMs?: number | null
  /** Called with the validated topics before streaming. Return `false` for a `403`, a `Response` to send your own, or `true` to allow. */
  readonly authorize?: (
    context: RequestContext<any, any>,
    topics: readonly string[],
  ) => boolean | Response | Promise<boolean | Response>
  /** Derives topics from the request instead of the `topic` query parameters, for example from the session. Return an empty array for a `400`. */
  readonly resolveTopics?: (context: RequestContext<any, any>) => readonly string[]
}

const DEFAULT_MAX_TOPICS = 32

/**
 * Creates the request handler that serves the SSE endpoint.
 *
 * It validates topics (`400` on missing, invalid or too many), runs `authorize`, reads `Last-Event-ID` (header first, then the `lastEventId` query parameter) and returns the stream.
 *
 * @param explicitBroker - Broker to use. If omitted, the one installed by {@link liveFramesMiddleware} is used.
 * @param options - See {@link LiveFramesHandlerOptions}.
 */
export function createLiveFramesHandler(
  explicitBroker?: LiveFrameBroker,
  options?: LiveFramesHandlerOptions,
): RequestHandler<any> {
  let rawMax = options?.maxTopics
  let maxTopics =
    typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.max(1, Math.floor(rawMax))
      : DEFAULT_MAX_TOPICS

  return async (context) => {
    let broker = explicitBroker ?? context.get(LiveFramesKey)
    if (!broker) {
      throw new Error(
        'LiveFrameBroker not found. Pass a broker to createLiveFramesHandler(broker) or install liveFramesMiddleware(broker) on your router.',
      )
    }

    let rawTopics = options?.resolveTopics
      ? options.resolveTopics(context)
      : context.url.searchParams.getAll(LIVE_FRAME_QUERY_TOPIC)

    if (rawTopics.length === 0) {
      return new Response('At least one topic query parameter is required', { status: 400 })
    }

    let rawLimit = Math.max(maxTopics * 4, 64)
    if (rawTopics.length > rawLimit) {
      return new Response('Too many topic parameters in request', { status: 400 })
    }

    let topics: string[]
    try {
      topics = Array.from(new Set(rawTopics.map(validateTopic)))
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Invalid topic'
      return new Response(message, { status: 400 })
    }

    if (topics.length > maxTopics) {
      return new Response(`Too many topics requested (max ${maxTopics})`, { status: 400 })
    }

    if (options?.authorize) {
      let authResult = await options.authorize(context, topics)
      if (authResult instanceof Response) {
        return authResult
      }
      if (!authResult) {
        return new Response('Forbidden', { status: 403 })
      }
    }

    let lastEventId =
      context.headers.get(LIVE_FRAME_HEADER_LAST_EVENT_ID)?.trim() ||
      context.url.searchParams.get(LIVE_FRAME_QUERY_LAST_EVENT_ID)

    return broker.createResponse(context.request, {
      topics,
      lastEventId,
      heartbeatIntervalMs: options?.heartbeatIntervalMs,
      retryMs: options?.retryMs,
    })
  }
}
