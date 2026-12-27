import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { createScenarioApp } from './app.tsx'
import { eventually } from '../helpers/eventually.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function open(t: any, name: string, topics: string[]) {
  let app = await createScenarioApp()
  let server = await createTestServer(app.fetch)
  let page = await t.serve({
    baseUrl: server.baseUrl,
    async close() {
      await app.close()
      await server.close()
    },
  })
  await page.goto(`/s/${name}`)
  for (let topic of topics) {
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!(topic), 1))
  }
  let send = (topic: string, html: string, mode: 'append' | 'replace' = 'replace', target = topic) =>
    app.broker.publishUnsafeHtml(topic, target, html, { mode })
  let text = (selector: string, expected: string) =>
    eventually(t, async () => assert.equal(await page.locator(selector).innerText(), expected))
  return { app, page, send, text }
}

describe('1D order, volume and limits', () => {
  it('31a a burst of replacements on an element ends on the last one', async (t) => {
    let { app, send, text } = await open(t, 'widgets', ['counter'])
    app.state.streams = 0
    for (let n = 1; n <= 1000; n++) await send('counter', `${n}<!--${'x'.repeat(2000)}-->`)
    await text('#counter', '1000')
    assert.equal(app.state.streams, 0, 'the healthy client was not dropped')
  })

  it('31b a burst of replacements on a frame ends on the last one', async (t) => {
    let { send, text } = await open(t, 'connected', ['connected'])
    // Big first, small last: an earlier replacement must not finish after a later one.
    for (let n = 1; n <= 40; n++) {
      let filler = n === 40 ? '' : `<span hidden>${'<b>x</b>'.repeat((40 - n) * 100)}</span>`
      await send('connected', `<p id="panel">v${n}</p>${filler}`, 'replace', 'panel')
    }
    await sleep(1500)
    await text('#panel', 'v40')
  })

  it('32 patches from two topics apply in publish order', async (t) => {
    let { page, send } = await open(t, 'widgets', ['user', 'orders'])
    await page.evaluate(() => {
      let log: string[] = ((window as any).__log = [])
      new MutationObserver((records) => {
        for (let record of records)
          for (let node of record.addedNodes) if (node.textContent) log.push(node.textContent)
      }).observe(document.body, { childList: true, subtree: true })
    })
    let expected: string[] = []
    for (let n = 0; n < 100; n++) {
      expected.push(`a${n}`, `b${n}`)
      await send('user', `<li>a${n}</li>`, 'append', 'notices')
      await send('orders', `<tr><td>b${n}</td></tr>`, 'append', 'rows')
    }
    await eventually(t, async () => assert.deepEqual(await page.evaluate(() => (window as any).__log), expected))
  })

  it('34 a message over 1 MiB and the ones right after it arrive', async (t) => {
    let { app, page, send, text } = await open(t, 'widgets', ['counter'])
    app.state.streams = 0
    await send('counter', `big<!--${'x'.repeat(3_000_000)}-->`)
    await send('counter', 'next')
    await send('counter', 'last')
    await text('#counter', 'last')
    assert.equal(app.state.streams, 0, 'the healthy client was not dropped')
    assert.equal(await page.locator('#counter').count(), 1)
  })

  it('36b nodes removed by the application are not retained', async (t) => {
    let { page, send, text } = await open(t, 'widgets', ['user'])
    await send('user', '<li>old</li>', 'append', 'notices')
    await text('#notices li', 'old')
    await page.evaluate(() => {
      let item = document.querySelector('#notices li')!
      ;(window as any).__ref = new WeakRef(item)
      item.remove()
    })
    await send('user', '<li>new</li>', 'append', 'notices')
    await text('#notices li', 'new')
    // Needs the Chrome DevTools Protocol.
    if (page.context().browser()!.browserType().name() !== 'chromium') return
    let cdp = await page.context().newCDPSession(page)
    await eventually(t, async () => {
      await cdp.send('HeapProfiler.collectGarbage')
      assert.equal(await page.evaluate(() => (window as any).__ref.deref() === undefined), true)
    })
  })
})
