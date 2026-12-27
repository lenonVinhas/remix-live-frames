import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { createMinimalApp } from './app.tsx'
import { eventually } from '../../test/helpers/eventually.ts'

describe('examples/minimal E2E (real Chromium hydration + <Frame> + SSE)', () => {
  it('hydrates LiveMessageList, receives live form/SSE patches without reload, blocks XSS, and cleans up on leave', async (t) => {
    let app = createMinimalApp()
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })

    let pageErrors: Error[] = []
    let consoleErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error))
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text())
      }
    })

    await page.goto('/')
    await page.locator('#messages-list[data-live-hydrated="true"]').waitFor()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('chat'), 1)
    })

    // Mark window so we prove subsequent updates happen live via SSE without full page reload
    await page.evaluate(() => {
      ;(window as { __noReloadSentinel?: string }).__noReloadSentinel = 'alive'
    })

    // Submit message through the hydrated LiveMessageForm (server replies 204 and pushes SSE patch)
    let [postResponse] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith('/messages')),
      (async () => {
        await page.getByLabel('Message').fill('Live from Chromium form')
        await page.getByRole('button', { name: 'Send' }).click()
      })(),
    ])
    assert.equal(postResponse.status(), 204)

    await eventually(t, async () => {
      let items = await page.locator('#messages-list li').allInnerTexts()
      assert.deepEqual(items, ['Welcome to remix-live-frames!', 'Live from Chromium form'])
      assert.equal(await page.getByLabel('Message').inputValue(), '')
    })

    assert.equal(
      await page.evaluate(() => (window as { __noReloadSentinel?: string }).__noReloadSentinel),
      'alive',
    )

    // Inject unsafe HTML patch through broker to verify real Chromium DOMTemplate sanitizer
    await app.broker.publishUnsafeHtml(
      'chat',
      'messages',
      '<li><img src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" srcset="javascript:window.__liveFrameXss = true 1x" onerror="window.__liveFrameXss = true"><script>window.__liveFrameXss = true</script>Safe <strong>markup</strong></li>',
      { mode: 'append' },
    )

    await eventually(t, async () => {
      let items = await page.locator('#messages-list li').allInnerTexts()
      assert.equal(items.length, 3)
      assert.ok(items[2]?.includes('Safe markup'))
    })

    let xssFlag = await page.evaluate(
      () => (window as { __liveFrameXss?: unknown }).__liveFrameXss,
    )
    assert.equal(xssFlag, undefined)
    assert.equal(await page.locator('#messages-list script').count(), 0)
    assert.equal(await page.locator('#messages-list img[onerror]').count(), 0)

    // Navigating away closes browser EventSource and drops server subscriber cleanly
    await page.goto('about:blank')
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('chat'), 0)
    })

    assert.deepEqual(pageErrors, [])
    assert.deepEqual(consoleErrors, [])
  })
})
