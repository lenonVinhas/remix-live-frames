import type { LiveFramePubSub, ReplayResult } from '../../src/server/index.ts'
import { parseEventId, validateTopic } from '../../src/shared/index.ts'
import type { LiveFramePatch, LiveFramePatchPayload } from '../../src/shared/index.ts'

/** The two connections the adapter needs. Wrap your Redis client in this. */
export interface RedisConnections {
  /** Sends one command and resolves with its reply. */
  command(...args: string[]): Promise<unknown>
  /** Subscribes a second connection to a pattern. Resolves once Redis has confirmed it. */
  psubscribe(pattern: string, listener: (channel: string, message: string) => void): Promise<void>
  /**
   * Calls `listener` each time the subscription has been restored after a lost connection. Your client must
   * reconnect and subscribe again by itself, and fail pending commands instead of keeping them forever.
   */
  onReconnect(listener: () => void): void
}

export interface RedisPubSubOptions {
  /** Prefix of every key and channel. */
  readonly prefix?: string
  /** Patches kept per topic for replay. */
  readonly maxHistoryPerTopic?: number
}

// One script, so that IDs, history and delivery order agree across application instances.
// KEYS: epoch, seq, history, evicted. ARGV: new epoch, payload, limit, channel, topic.
const PUBLISH = `
redis.call('SET', KEYS[1], ARGV[1], 'NX')
local id = redis.call('GET', KEYS[1]) .. '-' .. redis.call('INCR', KEYS[2])
local entry = id .. '\\n' .. ARGV[2]
redis.call('RPUSH', KEYS[3], entry)
while redis.call('LLEN', KEYS[3]) > tonumber(ARGV[3]) do
  local old = redis.call('LPOP', KEYS[3])
  redis.call('HSET', KEYS[4], ARGV[5], string.match(old, '%-(%d+)\\n'))
end
redis.call('PUBLISH', ARGV[4], entry)
return id
`

// KEYS: epoch, seq, history, evicted. ARGV: new epoch, lastEventId's epoch and seq, topic.
// Returns {'ok', entries} or {'expired', reason, resume point}.
const REPLAY = `
redis.call('SET', KEYS[1], ARGV[1], 'NX')
local epoch = redis.call('GET', KEYS[1])
local function expired(reason)
  return {'expired', reason, epoch .. '-' .. redis.call('INCR', KEYS[2])}
end
if ARGV[2] ~= epoch then return expired('epoch_mismatch') end
local seq = tonumber(ARGV[3])
local evicted = tonumber(redis.call('HGET', KEYS[4], ARGV[4]) or '0')
if seq < evicted or seq > tonumber(redis.call('GET', KEYS[2]) or '0') then
  return expired('history_expired')
end
return {'ok', redis.call('LRANGE', KEYS[3], 0, -1)}
`

// KEYS: epoch, seq. ARGV: new epoch. Takes a sequence number, so that resuming from it is past all history.
const CURSOR = `
redis.call('SET', KEYS[1], ARGV[1], 'NX')
return redis.call('GET', KEYS[1]) .. '-' .. redis.call('INCR', KEYS[2])
`

/** A {@link LiveFramePubSub} shared by every instance connected to the same Redis. */
export async function createRedisPubSub(
  redis: RedisConnections,
  options: RedisPubSubOptions = {},
): Promise<LiveFramePubSub> {
  let prefix = options.prefix ?? 'live-frames'
  let limit = String(options.maxHistoryPerTopic ?? 100)
  let listeners = new Map<string, Set<(patch: LiveFramePatch) => void>>()
  let channel = (topic: string) => `${prefix}:topic:${topic}`
  let keys = (topic: string) => [
    `${prefix}:epoch`,
    `${prefix}:seq`,
    `${prefix}:history:${topic}`,
    `${prefix}:evicted`,
  ]
  let newEpoch = () => crypto.randomUUID().slice(0, 8)

  let parse = (entry: string): LiveFramePatch => {
    let split = entry.indexOf('\n')
    return { ...JSON.parse(entry.slice(split + 1)), id: entry.slice(0, split) }
  }

  let gapListeners = new Set<() => void>()
  // Redis does not keep published messages, so whatever was sent while disconnected never arrives.
  redis.onReconnect(() => {
    for (let listener of gapListeners) listener()
  })

  // Subscribed once, up front, so that `subscribe()` takes effect as soon as it returns.
  await redis.psubscribe(`${prefix}:topic:*`, (name, message) => {
    let topic = name.slice(channel('').length)
    for (let listener of listeners.get(topic) ?? []) {
      try {
        listener(parse(message))
      } catch {
        // A failing subscriber must not stop the others.
      }
    }
  })

  return {
    async publish(rawTopic: string, payload: LiveFramePatchPayload) {
      let topic = validateTopic(rawTopic)
      let patch = { ...payload, topic }
      let id = await redis.command(
        'EVAL', PUBLISH, '4', ...keys(topic),
        newEpoch(), JSON.stringify(patch), limit, channel(topic), topic,
      )
      return { ...patch, id: String(id) }
    },

    async currentEventId() {
      return String(await redis.command('EVAL', CURSOR, '2', `${prefix}:epoch`, `${prefix}:seq`, newEpoch()))
    },

    subscribe(rawTopic, listener, signal) {
      if (signal?.aborted) return () => {}
      let topic = validateTopic(rawTopic)
      let set = listeners.get(topic) ?? new Set()
      listeners.set(topic, set.add(listener))
      let unsubscribe = () => {
        signal?.removeEventListener('abort', unsubscribe)
        set.delete(listener)
        if (set.size === 0 && listeners.get(topic) === set) listeners.delete(topic)
      }
      signal?.addEventListener('abort', unsubscribe, { once: true })
      return unsubscribe
    },

    async replaySince(rawTopic: string, lastEventId: string): Promise<ReplayResult> {
      let topic = validateTopic(rawTopic)
      let since = parseEventId(lastEventId)
      let reply = (await redis.command(
        'EVAL', REPLAY, '4', ...keys(topic),
        newEpoch(), since?.epoch ?? '', String(since?.seq ?? 0), topic,
      )) as [string, ...unknown[]]

      if (reply[0] === 'expired') {
        let reason = reply[1] as 'history_expired' | 'epoch_mismatch'
        return { status: 'expired', reason, lastEventId: String(reply[2]) }
      }
      let patches = (reply[1] as string[]).map(parse)
      return { status: 'ok', patches: patches.filter((p) => parseEventId(p.id)!.seq > since!.seq) }
    },

    onGap(listener) {
      gapListeners.add(listener)
      return () => void gapListeners.delete(listener)
    },

    getSubscriberCount(topic) {
      if (topic !== undefined) return listeners.get(validateTopic(topic))?.size ?? 0
      return [...listeners.values()].reduce((total, set) => total + set.size, 0)
    },

    close() {
      listeners.clear()
    },
  }
}
