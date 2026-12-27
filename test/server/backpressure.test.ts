import * as http from 'node:http'
import * as net from 'node:net'

import * as assert from 'remix/assert'
import { createRequestListener } from 'remix/node-fetch-server'
import { describe, it } from 'remix/test'

import { createLiveFrameBroker, createMemoryPubSub } from '../../src/server/index.ts'

const BIG = 'x'.repeat(100_000)
const GRACE_MS = 100
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('slow consumers', () => {
  it('drops a stream that stops reading instead of buffering without limit', async (t) => {
    let pubSub = createMemoryPubSub()
    let broker = createLiveFrameBroker({ pubSub, slowConsumerGraceMs: GRACE_MS })
    t.after(() => broker.close())
    let reader = broker.createStream({ topics: ['t'] }).getReader()

    for (let i = 0; i < 100; i++) await broker.publishUnsafeHtml('t', 'x', BIG)
    await sleep(GRACE_MS * 3)

    assert.equal(pubSub.getSubscriberCount?.('t'), 0)
    await assert.rejects(async () => {
      while (!(await reader.read()).done);
    })
  })

  it('keeps a client that reads a burst within the grace period', async (t) => {
    let pubSub = createMemoryPubSub()
    let broker = createLiveFrameBroker({ pubSub, slowConsumerGraceMs: GRACE_MS })
    t.after(() => broker.close())
    let reader = broker.createStream({ topics: ['t'] }).getReader()

    for (let i = 0; i < 100; i++) await broker.publishUnsafeHtml('t', 'x', BIG)
    let read = 0
    while (read < 100 * BIG.length) read += (await reader.read()).value!.byteLength
    await sleep(GRACE_MS * 3)

    assert.equal(pubSub.getSubscriberCount?.('t'), 1)
    await reader.cancel()
  })

  it('does not drop a client for the size of its own replay', async (t) => {
    let pubSub = createMemoryPubSub({ epoch: 'e' })
    let broker = createLiveFrameBroker({ pubSub, slowConsumerGraceMs: GRACE_MS })
    t.after(() => broker.close())
    for (let i = 0; i < 50; i++) await broker.publishUnsafeHtml('t', 'x', BIG)

    let reader = broker.createStream({ topics: ['t'], lastEventId: 'e-1' }).getReader()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await broker.publishUnsafeHtml('t', 'x', 'live')

    assert.equal(pubSub.getSubscriberCount?.('t'), 1)
    await reader.cancel()
  })

  it('releases a stalled TCP client over a real HTTP server', async (t) => {
    let pubSub = createMemoryPubSub()
    let broker = createLiveFrameBroker({ pubSub, slowConsumerGraceMs: GRACE_MS })
    let server = http.createServer(
      createRequestListener((request) => broker.createResponse(request, { topics: ['t'] })),
    )
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    let socket = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1')
    t.after(async () => {
      socket.destroy()
      await broker.close()
      server.closeAllConnections()
      server.close()
    })
    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n')
    socket.pause()
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(pubSub.getSubscriberCount?.('t'), 1)

    for (let i = 0; i < 500; i++) {
      await broker.publishUnsafeHtml('t', 'x', BIG)
      await new Promise((resolve) => setImmediate(resolve))
    }
    await sleep(GRACE_MS * 3)
    assert.equal(pubSub.getSubscriberCount?.('t'), 0)

    // Reading again must end the connection, and the server must survive it.
    let ended = new Promise((resolve) => socket.on('close', resolve))
    socket.on('error', () => {})
    socket.resume()
    await ended
  })
})
