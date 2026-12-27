// Browsers allow six HTTP/1.1 connections per origin, and every live tab holds one.
import { createTestServer } from 'remix/node-fetch-server/test'
import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createScenarioApp } from './app.tsx'
import { eventually } from '../helpers/eventually.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('many tabs over HTTP/1.1', () => {
  it('28 hidden tabs let others load, and catch up when shown', async (t) => {
    let app = await createScenarioApp()
    let server = await createTestServer(app.router.fetch)
    let served = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })
    // The served page's context takes one page only; the tabs need one they share.
    let context = await served.context().browser()!.newContext()
    t.after(() => context.close())
    let first = await context.newPage()
    let pages = [first]
    let visibility = (page: typeof served, state: 'visible' | 'hidden') =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
        document.dispatchEvent(new Event('visibilitychange'))
      }, state)
    let items = (page: typeof served) => page.locator('#durable li').allInnerTexts()

    // Six tabs, each one going to the background before the next opens.
    for (let n = 0; n < 8; n++) {
      let page = n === 0 ? first : await context.newPage()
      if (n > 0) pages.push(page)
      await page.goto(`${server.baseUrl}/s/durable`, { timeout: 20_000 })
      await page.locator('[data-ready]').waitFor({ state: 'attached' })
      await eventually(t, () => assert.ok(app.pubSub.getSubscriberCount!('durable') >= 1))
      await sleep(200)
      if (n < 7) await visibility(page, 'hidden')
      if (n < 7) await sleep(5_300)
    }
    assert.equal(app.pubSub.getSubscriberCount!('durable'), 1)

    app.state.durable.push('while-hidden')
    await app.broker.publishUnsafeHtml('durable', 'durable', '<li>while-hidden</li>', { mode: 'append' })
    await visibility(first, 'visible')
    await eventually(t, async () => assert.deepEqual(await items(first), ['while-hidden']))
  })
})
