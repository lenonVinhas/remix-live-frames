import type {
  LiveFrameMode,
  LiveFramePatch,
  LiveFramePatchPayload,
  LiveFrameResyncPayload,
  LiveFrameResyncReason,
} from './types.ts'

/** Version of the wire protocol. It changes when an older client could not apply a newer stream. */
export const LIVE_FRAME_PROTOCOL_VERSION = 1

/** SSE event names used on the wire. */
export const LIVE_FRAME_EVENTS = {
  /** Event carrying a {@link LiveFramePatchPayload}. */
  patch: 'live-frame:patch',
  /** Event asking clients to refresh because replay is impossible. */
  resync: 'live-frame:resync',
  /** Event with no action other than moving the resume point forward. */
  cursor: 'live-frame:cursor',
  /** First event of a stream: protocol version and heartbeat interval. */
  hello: 'live-frame:hello',
  /** Event carrying a {@link LiveFrameRejectedPayload}: topics the server is not serving on this stream. */
  rejected: 'live-frame:rejected',
  /** Sign of life sent while nothing else is. */
  heartbeat: 'live-frame:heartbeat',
} as const

/** Request header the browser sends on automatic `EventSource` reconnection. */
export const LIVE_FRAME_HEADER_LAST_EVENT_ID = 'Last-Event-ID'
/** Query parameter carrying a subscribed topic. Repeat it for multiple topics. */
export const LIVE_FRAME_QUERY_TOPIC = 'topic'
/** Query parameter used to resume after a client-driven reconnect. The `Last-Event-ID` header takes precedence. */
export const LIVE_FRAME_QUERY_LAST_EVENT_ID = 'lastEventId'
/** Query parameter naming a topic just subscribed to, whose history must not be replayed. Repeatable. */
export const LIVE_FRAME_QUERY_SKIP_REPLAY = 'skipReplay'

const MAX_IDENTIFIER_LENGTH = 128
const CONTROL_CHAR_PATTERN = /[\r\n\0]/

/** A parsed `<epoch>-<seq>` event ID. */
export interface ParsedEventId {
  /** Broker instance identifier. Changes when the broker restarts. */
  readonly epoch: string
  /** Monotonic sequence number within the epoch. */
  readonly seq: number
}

/**
 * Parses an event ID of the form `<epoch>-<seq>`.
 *
 * @param eventId - The raw ID. Surrounding whitespace is ignored.
 * @returns The parsed ID, or `null` when it is malformed.
 */
export function parseEventId(eventId: string): ParsedEventId | null {
  if (typeof eventId !== 'string') return null
  let trimmed = eventId.trim()
  let dashIndex = trimmed.lastIndexOf('-')
  if (dashIndex <= 0 || dashIndex === trimmed.length - 1) {
    return null
  }
  let epoch = trimmed.slice(0, dashIndex)
  let seqRaw = trimmed.slice(dashIndex + 1)
  if (!/^\d+$/.test(seqRaw)) {
    return null
  }
  let seq = Number(seqRaw)
  if (!Number.isSafeInteger(seq) || seq < 0) {
    return null
  }
  return { epoch, seq }
}

/** Type guard for {@link LiveFrameMode}. */
export function isLiveFrameMode(value: unknown): value is LiveFrameMode {
  return value === 'replace' || value === 'append' || value === 'prepend'
}

function isLiveFrameResyncReason(value: unknown): value is LiveFrameResyncReason {
  return value === 'history_expired' || value === 'epoch_mismatch' || value === 'transport_gap'
}

function validateIdentifier(value: string, label: 'topic' | 'target'): string {
  if (typeof value !== 'string') {
    throw new TypeError(`Invalid live frame ${label}: expected string`)
  }
  let trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_IDENTIFIER_LENGTH) {
    throw new RangeError(
      `Invalid live frame ${label}: length must be between 1 and ${MAX_IDENTIFIER_LENGTH}`,
    )
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed) || CONTROL_CHAR_PATTERN.test(value)) {
    throw new RangeError(`Invalid live frame ${label}: control characters are not allowed`)
  }
  return trimmed
}

/**
 * Validates and trims a topic.
 *
 * @throws {TypeError} If `topic` is not a string.
 * @throws {RangeError} If the length is outside 1-128 or it contains control characters.
 */
export function validateTopic(topic: string): string {
  return validateIdentifier(topic, 'topic')
}

/**
 * Validates and trims a target.
 *
 * @throws {TypeError} If `target` is not a string.
 * @throws {RangeError} If the length is outside 1-128 or it contains control characters.
 */
export function validateTarget(target: string): string {
  return validateIdentifier(target, 'target')
}

/** Serializes a patch payload to the JSON string sent in the SSE `data:` field. */
export function serializePatchPayload(payload: LiveFramePatchPayload): string {
  return JSON.stringify({
    topic: payload.topic,
    target: payload.target,
    mode: payload.mode,
    html: payload.html,
    timestamp: payload.timestamp,
    rendered: payload.rendered,
  })
}

/**
 * Parses and validates the `data:` of a `live-frame:patch` event.
 *
 * @param raw - The JSON string.
 * @param id - The event ID from the SSE `id:` field.
 * @returns The patch, or `null` when the payload is malformed or invalid.
 */
export function parsePatchPayload(raw: string, id: string): LiveFramePatch | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }

  let record = parsed as Record<string, unknown>
  if (
    typeof record.topic !== 'string' ||
    typeof record.target !== 'string' ||
    !isLiveFrameMode(record.mode) ||
    typeof record.html !== 'string'
  ) {
    return null
  }

  let topic: string
  let target: string
  try {
    topic = validateTopic(record.topic)
    target = validateTarget(record.target)
  } catch {
    return null
  }

  let timestamp =
    typeof record.timestamp === 'number' && Number.isFinite(record.timestamp)
      ? record.timestamp
      : Date.now()

  return {
    ...(record.rendered === true && record.mode === 'replace' ? { rendered: true } : {}),
    id,
    topic,
    target,
    mode: record.mode,
    html: record.html,
    timestamp,
  }
}

/** Serializes a resync payload to the JSON string sent in the SSE `data:` field. */
export function serializeResyncPayload(payload: LiveFrameResyncPayload): string {
  return JSON.stringify({
    topic: payload.topic,
    reason: payload.reason,
  })
}

/**
 * Parses and validates the `data:` of a `live-frame:resync` event.
 *
 * @returns The payload, or `null` when it is malformed.
 */
export function parseResyncPayload(raw: string): LiveFrameResyncPayload | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }

  let record = parsed as Record<string, unknown>
  if (typeof record.topic !== 'string' || !isLiveFrameResyncReason(record.reason)) {
    return null
  }

  let topic = record.topic.trim()
  if (topic.length === 0) {
    return null
  }

  return {
    topic,
    reason: record.reason,
  }
}
