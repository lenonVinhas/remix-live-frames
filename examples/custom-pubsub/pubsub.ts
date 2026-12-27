import type { LiveFramePubSub, ReplayResult } from '../../src/server/index.ts'
import { parseEventId, validateTopic } from '../../src/shared/index.ts'
import type { LiveFramePatch, LiveFramePatchPayload } from '../../src/shared/index.ts'

export interface SimulatedExternalBus {
  readonly epoch: string
  readonly maxHistoryPerTopic: number
  readonly target: EventTarget
  /** One counter for all topics: clients resume every topic from a single `lastEventId`. */
  seq: number
  /** Highest `seq` dropped from each topic's history. */
  readonly evicted: Map<string, number>
  readonly history: Map<string, LiveFramePatch[]>
}

export function createSimulatedExternalBus(
  options: { epoch?: string; maxHistoryPerTopic?: number } = {},
): SimulatedExternalBus {
  return {
    epoch: options.epoch ?? 'bus1',
    maxHistoryPerTopic: options.maxHistoryPerTopic ?? 50,
    target: new EventTarget(),
    seq: 0,
    evicted: new Map(),
    history: new Map(),
  }
}

export function createSimulatedBusPubSub(bus: SimulatedExternalBus): LiveFramePubSub {
  let listeners = new Set<() => void>()
  let closed = false

  return {
    async publish(rawTopic: string, payload: LiveFramePatchPayload): Promise<LiveFramePatch> {
      if (closed) throw new Error('SimulatedBusPubSub is closed')
      let topic = validateTopic(rawTopic)
      let seq = ++bus.seq

      let patch: LiveFramePatch = {
        ...payload,
        topic,
        id: `${bus.epoch}-${seq}`,
      }

      if (bus.maxHistoryPerTopic > 0) {
        let log = bus.history.get(topic) ?? []
        log.push(patch)
        if (log.length > bus.maxHistoryPerTopic) {
          bus.evicted.set(topic, parseEventId(log.shift()!.id)!.seq)
        }
        bus.history.set(topic, log)
      } else {
        bus.evicted.set(topic, seq)
      }

      bus.target.dispatchEvent(new CustomEvent(`topic:${topic}`, { detail: patch }))
      return patch
    },

    subscribe(
      rawTopic: string,
      listener: (patch: LiveFramePatch) => void,
      signal?: AbortSignal,
    ): () => void {
      if (closed || signal?.aborted) return () => {}
      let topic = validateTopic(rawTopic)
      let eventName = `topic:${topic}`
      let active = true

      let onEvent = (event: Event) => {
        if (!active) return
        try {
          listener((event as CustomEvent<LiveFramePatch>).detail)
        } catch {
          // A failing subscriber must not take the process or the others with it.
        }
      }

      let unsubscribe = () => {
        if (!active) return
        active = false
        bus.target.removeEventListener(eventName, onEvent)
        signal?.removeEventListener('abort', unsubscribe)
        listeners.delete(unsubscribe)
      }

      bus.target.addEventListener(eventName, onEvent)
      signal?.addEventListener('abort', unsubscribe, { once: true })
      listeners.add(unsubscribe)
      return unsubscribe
    },

    async replaySince(rawTopic: string, lastEventId: string): Promise<ReplayResult> {
      let topic = validateTopic(rawTopic)
      let parsed = parseEventId(lastEventId)
      if (!parsed || parsed.epoch !== bus.epoch) {
        return { status: 'expired', reason: 'epoch_mismatch', lastEventId: `${bus.epoch}-${++bus.seq}` }
      }

      // Gaps in a topic are normal with a shared counter; only eviction loses events.
      if (parsed.seq < (bus.evicted.get(topic) ?? 0) || parsed.seq > bus.seq) {
        return { status: 'expired', reason: 'history_expired', lastEventId: `${bus.epoch}-${++bus.seq}` }
      }

      let log = bus.history.get(topic) ?? []
      return {
        status: 'ok',
        patches: log.filter((entry) => parseEventId(entry.id)!.seq > parsed.seq),
      }
    },

    getSubscriberCount(): number {
      return listeners.size
    },

    close(): void {
      closed = true
      for (let unsub of Array.from(listeners)) {
        unsub()
      }
      listeners.clear()
    },
  }
}
