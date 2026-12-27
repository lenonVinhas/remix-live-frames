import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { createScenarioApp } from './app.tsx'
import { eventually } from '../helpers/eventually.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Opens the stream like a client would and collects the text it receives. */
async function connect(baseUrl: string, topics: string[], extra = '') {
  let controller = new AbortController()
  let query = topics.map((topic) => `topic=${encodeURIComponent(topic)}`).join('&')
  let response = await fetch(`${baseUrl}/_live/frames?${query}${extra}`, { signal: controller.signal })
  let client = { status: response.status, received: '', close: () => controller.abort() }
  if (response.ok) {
    let reader = response.body!.getReader()
    let decoder = new TextDecoder()
    void (async () => {
      while (true) {
        let { done, value } = await reader.read()
        if (done) break
        client.received += decoder.decode(value, { stream: true })
      }
    })().catch(() => {})
  }
  return client
}

async function start(t: any) {
  let app = await createScenarioApp()
  let server = await createTestServer(app.fetch)
  t.after(async () => {
    await app.close()
    await server.close()
  })
  return { app, baseUrl: server.baseUrl as string }
}

describe('1D server limits and load', () => {
  it('33 serves 32 topics and names the 33rd', async (t) => {
    let { app, baseUrl } = await start(t)
    let topics = Array.from({ length: 33 }, (_, n) => `t${n}`)
    let stream = await connect(baseUrl, topics)
    assert.equal(stream.status, 200)
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!(), 32))
    assert.equal(app.pubSub.getSubscriberCount!('t32'), 0)
    stream.close()
  })

  // The topics travel in the URL, and Node refuses request headers over 16 KiB. The client keeps under it.
  it('33b 32 long non-ASCII topics do not fit in the URL', async (t) => {
    let { baseUrl } = await start(t)
    let long = (n: number, letter: string) => `${n}-`.padEnd(128, letter)
    let ascii = await connect(baseUrl, Array.from({ length: 32 }, (_, n) => long(n, 'a')))
    let accented = await connect(baseUrl, Array.from({ length: 32 }, (_, n) => long(n, 'ã')))
    assert.equal(ascii.status, 200)
    assert.equal(accented.status, 431)
    ascii.close()
  })

  it('35 500 connections all receive and all are released', async (t) => {
    let { app, baseUrl } = await start(t)
    let clients = await Promise.all(Array.from({ length: 500 }, () => connect(baseUrl, ['load'])))
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!('load'), 500))
    await app.broker.publishUnsafeHtml('load', 'load', 'hello-all')
    await eventually(t, () => assert.equal(clients.filter((c) => c.received.includes('hello-all')).length, 500))
    for (let client of clients) client.close()
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!(), 0))
  })

  it('36 memory does not grow with the number of messages or connections', async (t) => {
    let { app, baseUrl } = await start(t)
    setFlagsFromString('--expose-gc')
    let gc = runInNewContext('gc') as () => void
    let round = async () => {
      let clients = await Promise.all(Array.from({ length: 50 }, () => connect(baseUrl, ['load'])))
      for (let n = 0; n < 2000; n++) {
        await app.broker.publishUnsafeHtml('load', 'load', 'x'.repeat(200))
        if (n % 20 === 0) await sleep(1)
      }
      for (let client of clients) client.close()
      await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!(), 0))
      await sleep(100)
      gc()
      return process.memoryUsage().heapUsed / 1e6
    }
    await round()
    let baseline = await round()
    let last = baseline
    for (let n = 0; n < 5; n++) last = await round()
    console.log(`heap after warm-up ${baseline.toFixed(1)} MB, after 5 more rounds ${last.toFixed(1)} MB`)
    assert.ok(last - baseline < 20, `grew ${(last - baseline).toFixed(1)} MB`)
  })
})
