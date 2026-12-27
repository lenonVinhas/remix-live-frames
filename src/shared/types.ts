/**
 * How a patch is applied to its target.
 *
 * - `replace`: swap the target's content.
 * - `append` / `prepend`: insert at the end / start of a host element. A Remix `<Frame>` handle only supports `replace`.
 */
export type LiveFrameMode = 'replace' | 'append' | 'prepend'

/** Why a client must resynchronize: the requested `Last-Event-ID` fell out of the bounded history (`history_expired`) or belongs to a previous broker epoch (`epoch_mismatch`). */
export type LiveFrameResyncReason = 'history_expired' | 'epoch_mismatch' | 'transport_gap'

/** Wire payload of a `live-frame:patch` event (the JSON in the SSE `data:` field). */
export interface LiveFramePatchPayload {
  /** Channel the patch was published to (1-128 characters, no control characters). */
  readonly topic: string
  /** Logical target inside the topic: a `<Frame name>` or the `target` of a `liveFrame()` mixin. */
  readonly target: string
  /** How the HTML is applied. */
  readonly mode: LiveFrameMode
  /** HTML fragment. Treated as untrusted by the client sanitizer unless `trustScripts` is set or `rendered` applies. */
  readonly html: string
  /** Set by `publishRendered`: output of the server's own renderer, applied to a `<Frame>` as it is, components included. */
  readonly rendered?: boolean
  /** Publication time in epoch milliseconds. */
  readonly timestamp: number
}

/** A published patch: the wire payload plus its event ID. */
export interface LiveFramePatch extends LiveFramePatchPayload {
  /** Event ID in `<epoch>-<seq>` form. Used as the SSE `id:` and for `Last-Event-ID` replay. */
  readonly id: string
}

/** Wire payload of a `live-frame:resync` event. */
export interface LiveFrameResyncPayload {
  /** Topic that needs a full refresh (`*` means every topic). */
  readonly topic: string
  /** Why replay was not possible. */
  readonly reason: LiveFrameResyncReason
}

/** Exponential backoff with jitter used for client reconnection. Non-finite values fall back to the defaults. */
export interface BackoffOptions {
  /** Delay before the first retry. Default `1000`. `0` disables the delay. */
  readonly baseDelayMs?: number
  /** Upper bound for the delay. Default `30000`. */
  readonly maxDelayMs?: number
  /** Growth factor per attempt (minimum `1`). Default `2`. */
  readonly factor?: number
  /** Fraction of the delay randomized, from `0` (none) to `1`. Default `0.3`. */
  readonly jitterRatio?: number
  /** Random source returning a value in `[0, 1]`. Inject a deterministic function in tests. Default `Math.random`. */
  readonly random?: () => number
}

/** Payload of `live-frame:rejected`. */
export interface LiveFrameRejectedPayload {
  /** Topics that were asked for and are not being served. */
  readonly topics: readonly string[]
  /** Why: over the server's `maxTopics`, or left out by the client because the URL would be too long. */
  readonly reason: 'too_many_topics' | 'url_too_long'
  /** Most topics one connection may have, or most characters of its URL. */
  readonly limit: number
}
