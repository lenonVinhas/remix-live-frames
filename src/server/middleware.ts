import {
  createContextKey,
  type Middleware,
  type RequestContext,
  type RequestHandler,
} from 'remix/router'

import {
  LIVE_FRAME_HEADER_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_LAST_EVENT_ID,
  LIVE_FRAME_QUERY_SKIP_REPLAY,
  LIVE_FRAME_QUERY_TOPIC,
} from '../shared/index.ts'
import { validatePublicTopic } from './broker.ts'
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
  /** Most topics served per connection. The rest are left out and named in `live-frame:rejected`. Default `32`. */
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
  /** Who the request is from, usually a user ID from the session. Enables per-key limits and `broker.disconnect()`. */
  readonly connectionKey?: (context: RequestContext<any, any>) => string | undefined | Promise<string | undefined>
  /** Derives topics from the request instead of the `topic` query parameters, for example from the session. Return an empty array for a `400`. */
  readonly resolveTopics?: (context: RequestContext<any, any>) => readonly string[]
}

const DEFAULT_MAX_TOPICS = 32
// Far more than a URL of this library's client can carry: past it, the request is not from a page.
const MAX_TOPIC_PARAMETERS = 1024

/**
 * Creates the request handler that serves the SSE endpoint.
 *
 * It validates topics (`400` on missing or invalid), leaves out those over `maxTopics`, runs `authorize`, reads `Last-Event-ID` (header first, then the `lastEventId` query parameter) and returns the stream.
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

    if (rawTopics.length > Math.max(maxTopics * 4, MAX_TOPIC_PARAMETERS)) {
      return new Response('Too many topic parameters in request', { status: 400 })
    }

    let requested: string[]
    try {
      requested = Array.from(new Set(rawTopics.map(validatePublicTopic)))
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Invalid topic'
      return new Response(message, { status: 400 })
    }

    // Serving the first ones keeps those regions working; refusing would stop every region on the page.
    let topics = requested.slice(0, maxTopics)
    let rejected =
      requested.length > maxTopics
        ? { topics: requested.slice(maxTopics), reason: 'too_many_topics' as const, limit: maxTopics }
        : undefined

    if (options?.authorize) {
      let authResult = await options.authorize(context, topics)
      if (authResult instanceof Response) {
        return authResult
      }
      if (!authResult) {
        return new Response('Forbidden', { status: 403 })
      }
    }

    // The header means the browser is retrying a connection that was already live: replay every topic.
    let headerEventId = context.headers.get(LIVE_FRAME_HEADER_LAST_EVENT_ID)?.trim()
    let lastEventId = headerEventId || context.url.searchParams.get(LIVE_FRAME_QUERY_LAST_EVENT_ID)
    let skipReplayTopics = headerEventId
      ? []
      : context.url.searchParams.getAll(LIVE_FRAME_QUERY_SKIP_REPLAY)

    return broker.createResponse(context.request, {
      key: await options?.connectionKey?.(context),
      topics,
      rejected,
      lastEventId,
      skipReplayTopics,
      heartbeatIntervalMs: options?.heartbeatIntervalMs,
      retryMs: options?.retryMs,
    })
  }
}
