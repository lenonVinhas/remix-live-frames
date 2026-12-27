import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { createE2eFixtureApp } from './fixture/app.tsx'
import { eventually } from '../helpers/eventually.ts'

describe('remix-live-frames E2E (Chromium hydration, multiplexing, reconnect, resync, XSS)', () => {
  it('multiplexes alpha & beta over one EventSource and enforces real Chromium DOM sanitization', async (t) => {
    let app = createE2eFixtureApp()
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })

    let pageErrors: Error[] = []
    page.on('pageerror', (error) => pageErrors.push(error))

    await page.goto('/multiplex')
    await page.locator('[data-hydrated="multiplex"]').waitFor()

    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('alpha'), 1)
      assert.equal(app.pubSub.getSubscriberCount?.('beta'), 1)
    })

    // Only ONE EventSource HTTP request should exist for both topics
    assert.equal(app.streamRequests.length, 1)
    assert.ok(app.streamRequests[0]?.includes('topic=alpha'))
    assert.ok(app.streamRequests[0]?.includes('topic=beta'))

    // Replace panel-a + append & prepend panel-b independently
    await app.broker.publishUnsafeHtml('alpha', 'panel-a', '<strong>alpha-updated</strong>', {
      mode: 'replace',
    })
    await app.broker.publishUnsafeHtml('beta', 'panel-b', '<li>beta-appended</li>', {
      mode: 'append',
    })
    await app.broker.publishUnsafeHtml('beta', 'panel-b', '<li>beta-prepended</li>', {
      mode: 'prepend',
    })

    await eventually(t, async () => {
      assert.equal(await page.locator('#panel-a').innerText(), 'alpha-updated')
      assert.deepEqual(await page.locator('#panel-b li').allInnerTexts(), [
        'beta-prepended',
        'beta-init',
        'beta-appended',
      ])
    })

    // Real Chromium DOM XSS matrix
    await app.broker.publishUnsafeHtml(
      'beta',
      'panel-b',
      [
        '<li>',
        '<script>window.__matrixXss = "script"</script>',
        '<svg><animate attributeName="href" values="javascript:window.__matrixXss=1" /></svg>',
        '<svg><animatetransform attributeName="transform" /></svg>',
        '<meta http-equiv="&#114;efresh" content="0;url=javascript:window.__matrixXss=2">',
        '<a id="xss-link" href="&#x6a;avascript:window.__matrixXss=3">Link</a>',
        '<img id="xss-srcset" srcset="javascript:window.__matrixXss=4 1x, /ok.png 2x" onerror="window.__matrixXss=5">',
        'safe-item',
        '</li>',
      ].join(''),
      { mode: 'append' },
    )

    await eventually(t, async () => {
      let items = await page.locator('#panel-b li').allInnerTexts()
      assert.ok(items.some((text) => text.includes('safe-item')))
    })

    assert.equal(await page.evaluate(() => (window as { __matrixXss?: unknown }).__matrixXss), undefined)
    assert.equal(await page.locator('#panel-b script').count(), 0)
    assert.equal(await page.locator('#panel-b animate').count(), 0)
    assert.equal(await page.locator('#panel-b animatetransform').count(), 0)
    assert.equal(await page.locator('#panel-b meta[http-equiv]').count(), 0)
    assert.equal(await page.locator('#xss-link').getAttribute('href'), null)
    assert.equal(await page.locator('#xss-srcset').getAttribute('srcset'), null)
    assert.equal(await page.locator('#xss-srcset').getAttribute('onerror'), null)

    // Still only 1 multiplexed SSE request throughout
    assert.equal(app.streamRequests.length, 1)
    assert.deepEqual(pageErrors, [])
  })

  it('replays missed events on reconnect via Last-Event-ID without losing state', async (t) => {
    let app = createE2eFixtureApp({ maxHistoryPerChannel: 20 })
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })

    await page.goto('/multiplex')
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('beta'), 1)
    })

    await app.broker.publishUnsafeHtml('beta', 'panel-b', '<li>before-drop</li>', { mode: 'append' })
    await eventually(t, async () => {
      assert.deepEqual(await page.locator('#panel-b li').allInnerTexts(), [
        'beta-init',
        'before-drop',
      ])
    })

    // Force-drop active SSE connection on server, publish while disconnected, let browser EventSource reconnect
    app.forceDropAllStreams()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('beta'), 0)
    })

    await app.broker.publishUnsafeHtml('beta', 'panel-b', '<li>missed-during-drop</li>', {
      mode: 'append',
    })

    await eventually(t, async () => {
      assert.equal(app.streamRequests.length >= 2, true)
      assert.deepEqual(await page.locator('#panel-b li').allInnerTexts(), [
        'beta-init',
        'before-drop',
        'missed-during-drop',
      ])
    })
  })

  it('reloads <Frame> cleanly on live-frame:resync when Last-Event-ID history expires and stays live', async (t) => {
    let app = createE2eFixtureApp({ maxHistoryPerChannel: 1 })
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })

    await page.goto('/resync')
    await page.locator('[data-hydrated="resync"]').waitFor()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('status'), 1)
      assert.equal(page.url().endsWith('/resync'), true)
    })
    assert.equal(await page.locator('#server-revision').innerText(), 'rev:1:initial')

    // Deliver patch #1 so browser tracks Last-Event-ID
    await app.broker.publishUnsafeHtml('status', 'status-frame', '<li>evt-1</li>', { mode: 'append' })
    await eventually(t, async () => {
      assert.deepEqual(await page.locator('#status-events li').allInnerTexts(), ['evt-1'])
    })

    // Force drop SSE, overflow history capacity=1 so Last-Event-ID is expired, and update SSR state
    app.forceDropAllStreams()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('status'), 0)
    })

    app.statusState.revision = 2
    app.statusState.label = 'resynced'
    await app.broker.publishUnsafeHtml('status', 'status-frame', '<li>evt-2-evicted</li>', {
      mode: 'append',
    })
    await app.broker.publishUnsafeHtml('status', 'status-frame', '<li>evt-3-latest</li>', {
      mode: 'append',
    })

    // Reconnect triggers live-frame:resync -> FrameHandle.reload() -> fresh SSR HTML in DOM
    await eventually(t, async () => {
      assert.equal(await page.locator('#server-revision').innerText(), 'rev:2:resynced')
      assert.equal(app.pubSub.getSubscriberCount?.('status'), 1)
    })

    // After Frame reload, component remains hydrated and receives new live SSE patches
    await app.broker.publishUnsafeHtml('status', 'status-frame', '<li>post-resync-live</li>', {
      mode: 'append',
    })
    await eventually(t, async () => {
      let items = await page.locator('#status-events li').allInnerTexts()
      assert.ok(items.includes('post-resync-live'))
    })
  })

  it('aborts and cleans up server subscription immediately when hydrated child unmounts', async (t) => {
    let app = createE2eFixtureApp()
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })

    await page.goto('/toggle')
    await page.locator('#toggle-box').waitFor()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('toggle'), 1)
    })

    await page.locator('#toggle-btn').click()
    await page.locator('#unmounted-state').waitFor()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('toggle'), 0)
    })

    await page.locator('#toggle-btn').click()
    await page.locator('#toggle-box').waitFor()
    await eventually(t, () => {
      assert.equal(app.pubSub.getSubscriberCount?.('toggle'), 1)
    })
  })

  it('never executes script from mutation-XSS payloads, on elements or <Frame>', async (t) => {
    let app = createE2eFixtureApp()
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })
    // Markup that changes meaning when serialized and parsed a second time.
    let payloads = [
      '<math><mtext><table><mglyph><style><img src=x onerror="window.__mxss=1">',
      '<form><math><mtext></form><form><mglyph><style></math><img src onerror=window.__mxss=2>',
    ]

    await page.goto('/multiplex')
    await page.locator('[data-hydrated="multiplex"]').waitFor()
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount?.('beta'), 1))
    for (let payload of payloads) {
      await app.broker.publishUnsafeHtml('beta', 'panel-b', payload, { mode: 'append' })
    }
    await app.broker.publishUnsafeHtml('beta', 'panel-b', '<li>done</li>', { mode: 'append' })
    await page.locator('#panel-b >> text=done').waitFor()
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal(await page.evaluate(() => (window as { __mxss?: number }).__mxss), undefined)

    await page.goto('/resync')
    await page.locator('[data-hydrated="resync"]').waitFor()
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount?.('status'), 1))
    for (let payload of payloads) {
      await app.broker.publishUnsafeHtml('status', 'status-frame', payload, { mode: 'replace' })
      await new Promise((resolve) => setTimeout(resolve, 500))
      assert.equal(await page.evaluate(() => (window as { __mxss?: number }).__mxss), undefined)
    }
  })

  async function openList(t: any) {
    let app = createE2eFixtureApp()
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })
    await page.goto('/doc')
    await page.locator('[data-hydrated="doc"]').waitFor()
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount?.('doc'), 1))
    return { app, page }
  }

  it('does not duplicate appended items when the <Frame> reloads', async (t) => {
    let { app, page } = await openList(t)
    let add = async (item: string) => {
      app.docItems.push(item)
      await app.broker.publishUnsafeHtml('doc', 'doc', `<li>${item}</li>`, { mode: 'append' })
    }
    let items = () => page.locator('#doc li').allInnerTexts()

    await add('two')
    await eventually(t, async () => assert.deepEqual(await items(), ['one', 'two']))
    for (let round = 0; round < 2; round++) {
      await page.locator('#reload').click()
      await new Promise((resolve) => setTimeout(resolve, 400))
      assert.deepEqual(await items(), ['one', 'two'])
    }
    await add('three')
    await eventually(t, async () => assert.deepEqual(await items(), ['one', 'two', 'three']))
  })

  it('appends into <svg> with the SVG namespace, still sanitized', async (t) => {
    let { app, page } = await openList(t)
    await app.broker.publishUnsafeHtml(
      'doc',
      'chart',
      '<circle r="5" cx="10" cy="10" onload="window.__svg=1"></circle><style><img src=x onerror="window.__svg=2"></style>',
      { mode: 'append' },
    )
    await page.locator('#chart circle').waitFor({ state: 'attached' })
    await new Promise((resolve) => setTimeout(resolve, 300))

    let namespace = await page.evaluate(() => document.querySelector('#chart circle')!.namespaceURI)
    assert.equal(namespace, 'http://www.w3.org/2000/svg')
    assert.equal(await page.evaluate(() => (window as { __svg?: number }).__svg), undefined)
    assert.equal(await page.locator('#chart img, #chart [onload]').count(), 0)
  })

  it('removes link and foreign form targets, and keeps <style> for Remix css()', async (t) => {
    let { app, page } = await openList(t)
    await app.broker.publishUnsafeHtml(
      'doc',
      'markup',
      [
        '<style>.kept{color:red}</style>',
        '<link rel="stylesheet" href="https://evil.example/x.css">',
        '<form id="away" action="https://evil.example/steal"><button formaction="//evil.example/b">x</button></form>',
        '<form id="home" action="/messages"></form>',
      ].join(''),
      { mode: 'append' },
    )
    await page.locator('#home').waitFor({ state: 'attached' })

    assert.equal(await page.locator('#markup link').count(), 0)
    assert.equal(await page.locator('#markup style').count(), 1)
    assert.equal(await page.locator('#away').getAttribute('action'), null)
    assert.equal(await page.locator('#away button').getAttribute('formaction'), null)
    assert.equal(await page.locator('#home').getAttribute('action'), '/messages')
  })
})
