/**
 * Conformance checks for {@link LiveFramePubSub} adapters. They use no test runner: register each case in yours.
 */
import type { LiveFramePubSub } from '../server/index.ts'
import { parseEventId } from '../shared/index.ts'
import type { LiveFramePatch, LiveFramePatchPayload } from '../shared/index.ts'

/** What a {@link pubSubContract} factory returns: a fresh transport, with nothing published yet. */
export interface PubSubUnderTest {
  /** The adapter. */
  readonly pubSub: LiveFramePubSub
  /** A second instance on the same transport, as another application server would have. */
  readonly peer?: LiveFramePubSub
  /** Breaks the connection to the transport and lets it come back. */
  readonly interrupt?: () => void | Promise<void>
  /** Releases everything the factory created. */
  readonly close?: () => void | Promise<void>
}

/** One check. */
export interface PubSubContractCase {
  /** What it verifies. */
  readonly name: string
  /** Rejects if the adapter does not conform. Parts that need an optional feature the adapter lacks pass. */
  readonly run: () => Promise<void>
}

/** Options of {@link pubSubContract}. */
export interface PubSubContractOptions {
  /** Patches per topic the adapter under test keeps for replay, if it bounds them by count. */
  readonly historyPerTopic?: number
  /** How long a delivery may take, in milliseconds. Default `2000`. */
  readonly timeoutMs?: number
}

const CONTROL_TOPIC = 'live-frame:control'

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const patch = (html: string, topic = 't'): LiveFramePatchPayload => ({
  topic,
  target: 'x',
  mode: 'replace',
  html,
  timestamp: 1,
})

/**
 * Returns the checks an adapter must pass.
 *
 * @example
 * ```ts
 * for (let { name, run } of pubSubContract(async () => ({ pubSub: createMemoryPubSub() }))) it(name, run)
 * ```
 */
export function pubSubContract(
  create: () => PubSubUnderTest | Promise<PubSubUnderTest>,
  options: PubSubContractOptions = {},
): PubSubContractCase[] {
  let timeoutMs = options.timeoutMs ?? 2_000

  async function until(condition: () => boolean, message: string): Promise<void> {
    let deadline = Date.now() + timeoutMs
    while (!condition()) {
      check(Date.now() < deadline, message)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }

  // Long enough for something that should not arrive to have arrived.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

  function collect(pubSub: LiveFramePubSub, topic = 't', signal?: AbortSignal) {
    let received: LiveFramePatch[] = []
    let stop = pubSub.subscribe(topic, (entry) => void received.push(entry), signal)
    return { received, stop, html: () => received.map((entry) => entry.html).join(',') }
  }

  function define(name: string, body: (under: PubSubUnderTest) => Promise<void>): PubSubContractCase {
    return {
      name,
      async run() {
        let under = await create()
        try {
          await body(under)
        } finally {
          await under.close?.()
        }
      },
    }
  }

  let cases = [
    define('gives <epoch>-<seq> IDs that increase across topics', async ({ pubSub }) => {
      let ids = []
      for (let topic of ['a', 'b', 'a']) ids.push((await pubSub.publish(topic, patch('x', topic))).id)
      let parsed = ids.map((id) => parseEventId(id))
      check(parsed.every(Boolean), `not <epoch>-<seq>: ${ids}`)
      check(new Set(parsed.map((id) => id!.epoch)).size === 1, `the epoch changes between publishes: ${ids}`)
      check(
        parsed[0]!.seq < parsed[1]!.seq && parsed[1]!.seq < parsed[2]!.seq,
        `one sequence must cover all topics: ${ids}`,
      )
    }),

    define('delivers in order, to the subscribers of the topic only, as soon as subscribe returns', async ({ pubSub }) => {
      let t = collect(pubSub, 't')
      let other = collect(pubSub, 'other')
      for (let n = 1; n <= 5; n++) await pubSub.publish('t', patch(String(n)))
      await until(() => t.received.length >= 5, `received only: ${t.html()}`)
      await settle()
      check(t.html() === '1,2,3,4,5', `wrong or repeated deliveries: ${t.html()}`)
      check(other.received.length === 0, 'a subscriber received another topic')
    }),

    define('keeps every field of the patch', async ({ pubSub }) => {
      let t = collect(pubSub)
      let sent = { ...patch('<p>"á"\n&</p>'), rendered: true }
      let published = await pubSub.publish('t', sent)
      await until(() => t.received.length > 0, 'nothing delivered')
      for (let key of Object.keys(sent) as Array<keyof typeof sent>) {
        check(t.received[0]![key] === sent[key], `the field "${key}" was lost or changed`)
      }
      check(t.received[0]!.id === published.id, 'the delivered ID differs from the returned one')
    }),

    define('stops delivering after unsubscribe or abort', async ({ pubSub }) => {
      let abort = new AbortController()
      let first = collect(pubSub)
      let second = collect(pubSub, 't', abort.signal)
      let witness = collect(pubSub)
      first.stop()
      abort.abort()
      await pubSub.publish('t', patch('x'))
      await until(() => witness.received.length > 0, 'nothing delivered')
      await settle()
      check(first.received.length === 0, 'delivered after unsubscribe')
      check(second.received.length === 0, 'delivered after abort')
    }),

    define('keeps delivering when one listener throws', async ({ pubSub }) => {
      pubSub.subscribe('t', () => {
        throw new Error('listener failure')
      })
      let t = collect(pubSub)
      await pubSub.publish('t', patch('x'))
      await until(() => t.received.length > 0, 'one failing listener stopped the others')
    }),

    define('carries the topic the broker uses to disconnect users', async ({ pubSub, peer }) => {
      let t = collect(peer ?? pubSub, CONTROL_TOPIC)
      await pubSub.publish(CONTROL_TOPIC, patch('user-1', CONTROL_TOPIC))
      await until(() => t.html() === 'user-1', 'the control topic is not delivered')
    }),

    define('replays what was published after an ID (if it replays)', async ({ pubSub }) => {
      if (!pubSub.replaySince) return
      let first = await pubSub.publish('t', patch('1'))
      await pubSub.publish('other', patch('elsewhere', 'other'))
      await pubSub.publish('t', patch('2'))
      await pubSub.publish('t', patch('3'))
      let replay = await pubSub.replaySince('t', first.id)
      check(replay.status === 'ok', 'a recent ID was reported as expired')
      let html = replay.patches.map((entry) => entry.html).join(',')
      check(html === '2,3', `expected 2,3 and replayed: ${html}`)
    }),

    define('says when an ID is from another epoch, with a point to resume from (if it replays)', async ({ pubSub }) => {
      if (!pubSub.replaySince) return
      await pubSub.publish('t', patch('1'))
      let replay = await pubSub.replaySince('t', 'another-1')
      check(replay.status === 'expired', 'replayed from an ID of another epoch')
      check(replay.lastEventId, 'no lastEventId: the client would be told to refresh on every reconnection')
      let next = await pubSub.replaySince('t', replay.lastEventId!)
      check(next.status === 'ok' && next.patches.length === 0, 'the returned lastEventId cannot be resumed from')
    }),

    define('gives a current ID that covers only what comes later (if it has one)', async ({ pubSub }) => {
      await pubSub.publish('t', patch('before'))
      let id = await pubSub.currentEventId?.()
      if (!id) return
      check(pubSub.replaySince, 'currentEventId() without replaySince()')
      await pubSub.publish('t', patch('after'))
      let replay = await pubSub.replaySince('t', id)
      check(replay.status === 'ok', 'the current ID was reported as expired')
      let html = replay.patches.map((entry) => entry.html).join(',')
      check(html === 'after', `expected only "after", replayed: ${html}`)
    }),

    define('delivers and replays across instances (if there is a peer)', async ({ pubSub, peer }) => {
      if (!peer) return
      let first = await pubSub.publish('t', patch('1'))
      // Over a network, "1" may still be on its way to the peer.
      await settle()
      let t = collect(peer)
      await pubSub.publish('t', patch('2'))
      await until(() => t.html() === '2', `the peer received: ${t.html()}`)
      if (!peer.replaySince) return
      let replay = await peer.replaySince('t', first.id)
      check(replay.status === 'ok' && replay.patches.map((entry) => entry.html).join() === '2', 'the peer cannot replay')
    }),

    define('reports a gap after losing its transport, and delivers again (if it can be interrupted)', async (under) => {
      let { pubSub, interrupt } = under
      if (!interrupt) return
      check(pubSub.onGap, 'a transport that can be interrupted must implement onGap()')
      let gaps = 0
      pubSub.onGap(() => gaps++)
      let t = collect(pubSub)
      await interrupt()
      await until(() => gaps > 0, 'onGap was not called')
      await pubSub.publish('t', patch('back'))
      await until(() => t.html().endsWith('back'), 'nothing delivered after the interruption')
    }),
  ]

  let limit = options.historyPerTopic
  if (limit !== undefined) {
    cases.push(
      define('says when the history no longer reaches', async ({ pubSub }) => {
        if (!pubSub.replaySince) return
        let first = await pubSub.publish('t', patch('0'))
        for (let n = 1; n <= limit + 1; n++) await pubSub.publish('t', patch(String(n)))
        let replay = await pubSub.replaySince('t', first.id)
        check(replay.status === 'expired', 'patches were dropped from the history and not reported')
      }),
    )
  }
  return cases
}
