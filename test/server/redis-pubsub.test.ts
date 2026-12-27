import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createRedisPubSub } from '../../examples/redis-pubsub/pubsub.ts'
import { createLiveFrameBroker } from '../../src/server/index.ts'
import { hasRedis, startRedis } from '../helpers/redis.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Two application instances sharing one Redis. */
async function instances(t: any, maxHistoryPerTopic = 100) {
  let redis = await startRedis()
  let brokers = []
  let pubSubs = []
  for (let n = 0; n < 2; n++) {
    let pubSub = await createRedisPubSub(await redis.connections(), { maxHistoryPerTopic })
    pubSubs.push(pubSub)
    brokers.push(createLiveFrameBroker({ pubSub }))
  }
  t.after(async () => {
    for (let broker of brokers) await broker.close()
    redis.stop()
  })
  return { a: brokers[0]!, b: brokers[1]!, pubSubB: pubSubs[1]!, redis }
}

function listen(broker: ReturnType<typeof createLiveFrameBroker>, lastEventId?: string, topics = ['t']) {
  let reader = broker.createStream({ topics, lastEventId }).getReader()
  let client = { text: '', close: () => reader.cancel() }
  let decoder = new TextDecoder()
  void (async () => {
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      client.text += decoder.decode(value)
    }
  })()
  return client
}

const count = (text: string, needle: string) => text.split(needle).length - 1
const suite = hasRedis ? describe : describe.skip

suite('47 Redis transport across two instances', () => {
  for (let [outage, cause] of [
    ['dropped connections', 'dropConnections'],
    ['a Redis restart', 'restart'],
  ] as const) {
    it(`tells open streams to refresh after ${outage}, and keeps delivering`, async (t) => {
      let { a, b, redis } = await instances(t)
      let client = listen(b)
      await sleep(100)
      await redis[cause]()
      for (let waited = 0; count(client.text, 'transport_gap') === 0 && waited < 100; waited++) await sleep(50)
      assert.ok(count(client.text, 'transport_gap') > 0, client.text)

      await a.publishUnsafeHtml('t', 'x', 'after-outage')
      await sleep(200)
      assert.equal(count(client.text, 'after-outage'), 1)
    })
  }

  it('disconnects a user whose stream is on the other instance', async (t) => {
    let { a, b, pubSubB } = await instances(t)
    let reader = b.createStream({ topics: ['t'], key: 'ana' }).getReader()
    await sleep(50)
    await a.disconnect('ana')
    while (!(await reader.read()).done);
    assert.equal(pubSubB.getSubscriberCount!(), 0)
  })

  it('gives a render position on one instance that the other resumes from', async (t) => {
    let { a, b } = await instances(t)
    let cursor = await a.cursor()
    await a.publishUnsafeHtml('t', 'x', 'meanwhile')
    let client = listen(b, cursor!)
    await sleep(100)
    assert.equal(count(client.text, 'meanwhile'), 1)
    assert.equal(count(client.text, 'live-frame:resync'), 0)
  })

  it('delivers to the other instance, in publish order across topics', async (t) => {
    let { a, b } = await instances(t)
    let client = listen(b, undefined, ['t', 'u'])
    for (let n = 0; n < 20; n++) await a.publishUnsafeHtml(n % 2 ? 'u' : 't', 'x', `m${n}.`)
    await sleep(100)
    let seen = [...client.text.matchAll(/"html":"(m\d+)\./g)].map((m) => m[1])
    assert.deepEqual(seen, Array.from({ length: 20 }, (_, n) => `m${n}`))
    await client.close()
  })

  it('resumes on another instance from an ID given by the first', async (t) => {
    let { a, b, pubSubB } = await instances(t)
    let seen = await a.publishUnsafeHtml('t', 'x', 'seen')
    await a.publishUnsafeHtml('t', 'x', 'missed')
    let client = listen(b, seen.id)
    await a.publishUnsafeHtml('t', 'x', 'during')
    await sleep(100)
    await b.publishUnsafeHtml('t', 'x', 'after')
    await sleep(100)
    assert.equal(count(client.text, '"html":"seen"'), 0)
    for (let html of ['missed', 'during', 'after']) assert.equal(count(client.text, `"html":"${html}"`), 1, html)
    await client.close()
    assert.equal(pubSubB.getSubscriberCount!(), 0)
  })

  it('asks for one resync when the history no longer reaches', async (t) => {
    let { a, b } = await instances(t, 3)
    let first = await a.publishUnsafeHtml('t', 'x', '0')
    for (let n = 1; n <= 10; n++) await a.publishUnsafeHtml('t', 'x', String(n))
    let client = listen(b, first.id)
    await sleep(100)
    assert.equal(count(client.text, 'event: live-frame:resync'), 1)
    let resumeId = /id: (\S+)/.exec(client.text)![1]!
    await client.close()

    let again = listen(b, resumeId)
    await sleep(100)
    assert.equal(count(again.text, 'live-frame:resync'), 0)
    await again.close()
  })
})
