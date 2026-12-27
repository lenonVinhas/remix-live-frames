import { parseEventId, validateTopic } from '../shared/index.ts'
import type { LiveFramePatch, LiveFramePatchPayload } from '../shared/index.ts'

/** Result of {@link LiveFramePubSub.replaySince}: the missed patches (`ok`) or a signal that replay is impossible (`expired`), which makes the broker send `live-frame:resync`. */
export type ReplayResult =
  | {
      /** Replay succeeded. */
      readonly status: 'ok'
      /** Patches published after the requested ID, in order. */
      readonly patches: readonly LiveFramePatch[]
    }
  | {
      /** Replay is not possible; the client must resynchronize. */
      readonly status: 'expired'
      /** Why replay is not possible. */
      readonly reason?: 'history_expired' | 'epoch_mismatch'
      /** Latest event ID. Lets the client resume from here after resynchronizing, instead of resyncing again. */
      readonly lastEventId?: string
    }

/** Contract for the transport that fans patches out to subscribers. Implement it to share patches across processes (Redis, Postgres, ...). The default is {@link createMemoryPubSub}. */
export interface LiveFramePubSub {
  /** Stores and broadcasts a patch, returning it with its assigned event ID. */
  publish(topic: string, patch: LiveFramePatchPayload): Promise<LiveFramePatch>
  /** Subscribes to a topic. Returns an unsubscribe function. If `signal` is given, aborting it must unsubscribe automatically. */
  subscribe(
    topic: string,
    listener: (patch: LiveFramePatch) => void,
    signal?: AbortSignal,
  ): () => void
  /** Optional. Returns the patches published after `lastEventId`, or `expired` if that is no longer possible. */
  replaySince?(topic: string, lastEventId: string): Promise<ReplayResult>
  /**
   * Optional. An event ID to resume from: replaying since it returns only what is published after this call.
   * `null` if this transport cannot replay.
   */
  currentEventId?(): string | null | Promise<string | null>
  /**
   * Optional, and needed by any transport over a network. Call `listener` when messages may not have reached
   * the subscribers, typically after reconnecting: with a topic, or without one if any topic may be affected.
   * The broker then tells the clients to refresh. Returns a function that removes the listener.
   */
  onGap?(listener: (topic?: string) => void): () => void
  /** Optional. Number of active subscribers for a topic (or in total). Useful for tests and leak checks. */
  getSubscriberCount?(topic?: string): number
  /** Optional. Releases resources and detaches every subscriber. */
  close?(): Promise<void> | void
}

/** Options for {@link createMemoryPubSub}. */
export interface MemoryPubSubOptions {
  /** Epoch used in event IDs. Default: random per instance. */
  readonly epoch?: string
  /** Ring-buffer size per topic used for replay. `0` disables history. Default `100`. */
  readonly maxHistoryPerChannel?: number
  /** Memory for the replay history of all topics together, estimated at two bytes per character. The oldest entries go first. Default `67108864` (64 MiB). */
  readonly maxHistoryBytes?: number
  /** How long a patch stays replayable. Default `300000` (5 minutes). */
  readonly historyTtlMs?: number
  /** Clock in milliseconds. Default `Date.now`. */
  readonly now?: () => number
}

interface HistoryEntry {
  readonly seq: number
  readonly patch: LiveFramePatch
  readonly storedAt: number
}

interface ChannelHistory {
  entries: HistoryEntry[]
  evictedSeq: number
  lastUpdatedAt: number
}

const DEFAULT_MAX_HISTORY = 100
const DEFAULT_MAX_HISTORY_BYTES = 64 * 1024 * 1024
const DEFAULT_HISTORY_TTL_MS = 5 * 60_000
const MAX_WATERMARK_TOPICS = 4_096

/**
 * Creates an in-process {@link LiveFramePubSub} with a bounded, TTL-limited replay history and leak-free subscriptions.
 *
 * It does not share state across processes; use a custom adapter for multi-instance deployments.
 */
export function createMemoryPubSub(options?: MemoryPubSubOptions): LiveFramePubSub {
  // Drawn on first use: Workers do not allow random values at module scope.
  let drawnEpoch = options?.epoch?.trim() || ''
  let epoch = () => (drawnEpoch ||= crypto.randomUUID().slice(0, 8))
  let maxHistory =
    typeof options?.maxHistoryPerChannel === 'number' &&
    Number.isFinite(options.maxHistoryPerChannel)
      ? Math.max(0, Math.floor(options.maxHistoryPerChannel))
      : DEFAULT_MAX_HISTORY
  let historyTtlMs =
    typeof options?.historyTtlMs === 'number' && Number.isFinite(options.historyTtlMs)
      ? Math.max(0, options.historyTtlMs)
      : DEFAULT_HISTORY_TTL_MS
  let maxHistoryBytes = options?.maxHistoryBytes ?? DEFAULT_MAX_HISTORY_BYTES
  let now = options?.now ?? Date.now

  let seq = 0
  // Every entry still in a history, oldest first, to find what to drop when over `maxHistoryBytes`.
  let retained = new Map<number, { topic: string; bytes: number }>()
  let retainedBytes = 0
  let closed = false
  let lastSweepAt = now()
  let globalEvictedSeq = 0
  let subscribers = new Map<string, Set<(patch: LiveFramePatch) => void>>()
  let activeUnsubscribers = new Set<() => void>()
  let histories = new Map<string, ChannelHistory>()
  let evictedWatermarks = new Map<string, number>()

  // Takes a new sequence number, so that resuming from it is past everything already evicted.
  function resumePoint(): string {
    return `${epoch()}-${++seq}`
  }

  function recordWatermark(topic: string, evictedSeq: number): void {
    if (evictedSeq <= 0) return
    let prev = evictedWatermarks.get(topic) ?? 0
    let next = Math.max(prev, evictedSeq)
    // Refresh recency position in Map so active/recently-updated topics are not evicted first.
    evictedWatermarks.delete(topic)
    evictedWatermarks.set(topic, next)
    if (evictedWatermarks.size > MAX_WATERMARK_TOPICS) {
      let oldestKey = evictedWatermarks.keys().next().value
      if (oldestKey !== undefined) {
        let oldestVal = evictedWatermarks.get(oldestKey) ?? 0
        globalEvictedSeq = Math.max(globalEvictedSeq, oldestVal)
        evictedWatermarks.delete(oldestKey)
      }
    }
  }

  // Call for every entry that leaves a history.
  function release(entrySeq: number): void {
    retainedBytes -= retained.get(entrySeq)?.bytes ?? 0
    retained.delete(entrySeq)
  }

  function trimToBudget(): void {
    for (let [oldestSeq, { topic }] of retained) {
      if (retainedBytes <= maxHistoryBytes) break
      let history = histories.get(topic)
      // The oldest of all is also the oldest of its topic.
      if (history?.entries[0]?.seq === oldestSeq) {
        history.entries.shift()
        history.evictedSeq = Math.max(history.evictedSeq, oldestSeq)
      }
      release(oldestSeq)
    }
  }

  function pruneChannelHistory(
    topic: string,
    channelHistory: ChannelHistory,
    currentTime: number,
  ): boolean {
    if (historyTtlMs <= 0) {
      let last = channelHistory.entries.at(-1)
      if (last) {
        channelHistory.evictedSeq = Math.max(channelHistory.evictedSeq, last.seq)
        for (let entry of channelHistory.entries) release(entry.seq)
        channelHistory.entries = []
      }
      recordWatermark(topic, channelHistory.evictedSeq)
      histories.delete(topic)
      return true
    }

    let cutoff = currentTime - historyTtlMs
    while (channelHistory.entries.length > 0 && channelHistory.entries[0]!.storedAt < cutoff) {
      let removed = channelHistory.entries.shift()!
      channelHistory.evictedSeq = Math.max(channelHistory.evictedSeq, removed.seq)
      release(removed.seq)
    }

    while (channelHistory.entries.length > maxHistory) {
      let removed = channelHistory.entries.shift()!
      channelHistory.evictedSeq = Math.max(channelHistory.evictedSeq, removed.seq)
      release(removed.seq)
    }

    if (
      channelHistory.entries.length === 0 &&
      currentTime - channelHistory.lastUpdatedAt > historyTtlMs &&
      !subscribers.has(topic)
    ) {
      recordWatermark(topic, channelHistory.evictedSeq)
      histories.delete(topic)
      return true
    }

    return false
  }

  function sweepExpiredHistories(currentTime: number): void {
    if (histories.size === 0) return
    lastSweepAt = currentTime
    for (let [topic, channelHistory] of Array.from(histories.entries())) {
      pruneChannelHistory(topic, channelHistory, currentTime)
    }
  }

  return {
    async publish(rawTopic, payload) {
      if (closed) {
        throw new Error('LiveFramePubSub is closed')
      }
      let topic = validateTopic(rawTopic)
      let currentTime = now()
      let nextSeq = ++seq
      let patch: LiveFramePatch = {
        ...payload,
        topic,
        id: `${epoch()}-${nextSeq}`,
      }

      if (maxHistory > 0 && historyTtlMs > 0) {
        let channelHistory = histories.get(topic)
        if (!channelHistory) {
          let prevWatermark = evictedWatermarks.get(topic)
          channelHistory = {
            entries: [],
            evictedSeq: prevWatermark ?? globalEvictedSeq,
            lastUpdatedAt: currentTime,
          }
          histories.set(topic, channelHistory)
        }
        channelHistory.entries.push({ seq: nextSeq, patch, storedAt: currentTime })
        channelHistory.lastUpdatedAt = currentTime
        let bytes = (patch.html.length + patch.topic.length + patch.target.length + 100) * 2
        retained.set(nextSeq, { topic, bytes })
        retainedBytes += bytes
        pruneChannelHistory(topic, channelHistory, currentTime)
        trimToBudget()
        if (currentTime < lastSweepAt) {
          lastSweepAt = currentTime
        }
        if (histories.size > 64 && currentTime - lastSweepAt >= Math.min(historyTtlMs, 30_000)) {
          sweepExpiredHistories(currentTime)
        }
      }

      let listeners = subscribers.get(topic)
      if (listeners && listeners.size > 0) {
        for (let listener of Array.from(listeners)) {
          try {
            listener(patch)
          } catch {
            // Isolate subscriber failures so broadcast continues to remaining listeners.
          }
        }
      }

      return patch
    },

    subscribe(rawTopic, listener, signal) {
      if (closed || signal?.aborted) {
        return () => {}
      }

      let topic = validateTopic(rawTopic)
      let listeners = subscribers.get(topic)
      if (!listeners) {
        listeners = new Set()
        subscribers.set(topic, listeners)
      }
      listeners.add(listener)

      let active = true
      let unsubscribe = () => {
        if (!active) return
        active = false
        activeUnsubscribers.delete(unsubscribe)
        signal?.removeEventListener('abort', unsubscribe)
        let current = subscribers.get(topic)
        if (current) {
          current.delete(listener)
          if (current.size === 0) {
            subscribers.delete(topic)
          }
        }
      }

      activeUnsubscribers.add(unsubscribe)
      signal?.addEventListener('abort', unsubscribe, { once: true })
      return unsubscribe
    },

    currentEventId() {
      if (closed || maxHistory === 0 || historyTtlMs === 0) return null
      return resumePoint()
    },

    async replaySince(rawTopic, lastEventId) {
      let topic = validateTopic(rawTopic)
      if (closed || maxHistory === 0 || historyTtlMs === 0) {
        return { status: 'expired', reason: 'history_expired', lastEventId: resumePoint() }
      }

      let parsed = parseEventId(lastEventId)
      if (!parsed || parsed.epoch !== epoch()) {
        return { status: 'expired', reason: 'epoch_mismatch', lastEventId: resumePoint() }
      }

      let channelHistory = histories.get(topic)
      let topicWatermark = evictedWatermarks.get(topic) ?? 0

      if (!channelHistory) {
        let deletedWatermark = Math.max(globalEvictedSeq, topicWatermark)
        if (parsed.seq <= deletedWatermark || parsed.seq > seq) {
          return { status: 'expired', reason: 'history_expired', lastEventId: resumePoint() }
        }
        return { status: 'ok', patches: [] }
      }

      let deleted = pruneChannelHistory(topic, channelHistory, now())
      let effectiveEvicted = Math.max(topicWatermark, channelHistory.evictedSeq)
      if (deleted || parsed.seq <= effectiveEvicted || parsed.seq > seq) {
        return { status: 'expired', reason: 'history_expired', lastEventId: resumePoint() }
      }

      let missed = channelHistory.entries
        .filter((entry) => entry.seq > parsed.seq)
        .map((entry) => entry.patch)

      return { status: 'ok', patches: missed }
    },

    getSubscriberCount(topic) {
      if (topic !== undefined) {
        return subscribers.get(validateTopic(topic))?.size ?? 0
      }
      let total = 0
      for (let set of subscribers.values()) {
        total += set.size
      }
      return total
    },

    close() {
      closed = true
      for (let unsubscribe of Array.from(activeUnsubscribers)) {
        unsubscribe()
      }
      activeUnsubscribers.clear()
      subscribers.clear()
      histories.clear()
      retained.clear()
      retainedBytes = 0
      evictedWatermarks.clear()
    },
  }
}
