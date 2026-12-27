import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createSimulatedBusPubSub, createSimulatedExternalBus } from '../../examples/custom-pubsub/pubsub.ts'
import { createRedisPubSub } from '../../examples/redis-pubsub/pubsub.ts'
import { createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFramePubSub } from '../../src/server/index.ts'
import { pubSubContract } from '../../src/testing/index.ts'
import { hasRedis, startRedis } from '../helpers/redis.ts'

describe('contract: memory', () => {
  for (let { name, run } of pubSubContract(() => ({ pubSub: createMemoryPubSub({ maxHistoryPerChannel: 5 }) }), {
    historyPerTopic: 5,
  })) {
    it(name, run)
  }
})

describe('contract: simulated bus example', () => {
  let create = () => {
    let bus = createSimulatedExternalBus({ maxHistoryPerTopic: 5 })
    return { pubSub: createSimulatedBusPubSub(bus), peer: createSimulatedBusPubSub(bus) }
  }
  for (let { name, run } of pubSubContract(create, { historyPerTopic: 5 })) it(name, run)
})

;(hasRedis ? describe : describe.skip)('contract: Redis example', () => {
  let create = async () => {
    let redis = await startRedis()
    let options = { maxHistoryPerTopic: 5 }
    return {
      pubSub: await createRedisPubSub(await redis.connections(), options),
      peer: await createRedisPubSub(await redis.connections(), options),
      // Every connection dropped, the server and its data kept.
      interrupt: () => redis.dropConnections(),
      close: () => redis.stop(),
    }
  }
  for (let { name, run } of pubSubContract(create, { historyPerTopic: 5 })) it(name, run)
})

describe('contract: it fails a broken adapter', () => {
  it('rejects one that loses a field and numbers per topic', async () => {
    let broken = (): LiveFramePubSub => {
      let inner = createMemoryPubSub()
      let counts = new Map<string, number>()
      return {
        ...inner,
        async publish(topic, payload) {
          let { rendered: _, ...rest } = payload
          let patch = await inner.publish(topic, rest)
          counts.set(topic, (counts.get(topic) ?? 0) + 1)
          return { ...patch, id: `e-${counts.get(topic)}` }
        },
      }
    }
    let failed: string[] = []
    for (let { name, run } of pubSubContract(() => ({ pubSub: broken() }), { timeoutMs: 200 })) {
      await run().catch(() => failed.push(name))
    }
    assert.ok(failed.includes('gives <epoch>-<seq> IDs that increase across topics'), failed.join('; '))
    assert.ok(failed.includes('keeps every field of the patch'), failed.join('; '))
  })
})
