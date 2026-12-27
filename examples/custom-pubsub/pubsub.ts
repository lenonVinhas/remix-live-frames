import type { LiveFramePubSub, ReplayResult } from '../../src/server/index.ts'
import { parseEventId, validateTopic } from '../../src/shared/index.ts'
import type { LiveFramePatch, LiveFramePatchPayload } from '../../src/shared/index.ts'

export interface SimulatedExternalBus {
  readonly epoch: string
  readonly maxHistoryPerTopic: number
  readonly target: EventTarget
  readonly sequences: Map<string, number>
  readonly history: Map<string, LiveFramePatch[]>
}

export function createSimulatedExternalBus(
  options: { epoch?: string; maxHistoryPerTopic?: number } = {},
): SimulatedExternalBus {
  return {
    epoch: options.epoch ?? 'bus1',
    maxHistoryPerTopic: options.maxHistoryPerTopic ?? 50,
    target: new EventTarget(),
    sequences: new Map(),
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
      let seq = (bus.sequences.get(topic) ?? 0) + 1
      bus.sequences.set(topic, seq)

      let patch: LiveFramePatch = {
        ...payload,
        topic,
        id: `${bus.epoch}-${seq}`,
      }

      if (bus.maxHistoryPerTopic > 0) {
        let log = bus.history.get(topic) ?? []
        log.push(patch)
        if (log.length > bus.maxHistoryPerTopic) {
          log.shift()
        }
        bus.history.set(topic, log)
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
        listener((event as CustomEvent<LiveFramePatch>).detail)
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
        return { status: 'expired', reason: 'epoch_mismatch' }
      }

      let log = bus.history.get(topic) ?? []
      if (log.length === 0) {
        let currentSeq = bus.sequences.get(topic) ?? 0
        return parsed.seq >= currentSeq
          ? { status: 'ok', patches: [] }
          : { status: 'expired', reason: 'history_expired' }
      }

      let firstSeq = parseEventId(log[0]!.id)!.seq
      if (parsed.seq + 1 < firstSeq) {
        return { status: 'expired', reason: 'history_expired' }
      }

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
