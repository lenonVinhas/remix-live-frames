import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { createScenarioApp } from './app.tsx'
import { eventually } from '../helpers/eventually.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function open(t: any, name: string, topics: string[]) {
  let app = await createScenarioApp()
  let server = await createTestServer(app.router.fetch)
  let page = await t.serve({
    baseUrl: server.baseUrl,
    async close() {
      await app.close()
      await server.close()
    },
  })
  let errors: string[] = []
  page.on('pageerror', (error: Error) => errors.push(error.message))
  await page.goto(`/s/${name}`)
  let subscribed = (topic: string, count = 1) =>
    eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!(topic), count))
  for (let topic of topics) await subscribed(topic)

  let send = (topic: string, html: string, mode: 'append' | 'prepend' | 'replace' = 'replace', target = topic) =>
    app.broker.publishUnsafeHtml(topic, target, html, { mode })
  /** Waits until the texts of `selector` equal `expected`. */
  let shows = (selector: string, expected: string[]) =>
    eventually(t, async () => assert.deepEqual(await page.locator(selector).allInnerTexts(), expected))
  return { app, page, server, errors, subscribed, send, shows }
}

describe('1A common uses', () => {
  it('00 render gap: what is published before the stream opens still arrives', async (t) => {
    let app = await createScenarioApp()
    app.state.streamDelayMs = 500
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })
    await page.goto('/s/resumed')
    await eventually(t, () => assert.ok(app.state.streams > 0))
    assert.equal(app.pubSub.getSubscriberCount!('resumed'), 0)
    await app.broker.publishUnsafeHtml('resumed', 'resumed', '<li>meanwhile</li>', { mode: 'append' })
    await eventually(t, async () => assert.deepEqual(await page.locator('#resumed li').allInnerTexts(), ['meanwhile']))
  })

  it('01 chat: a message sent from one tab reaches both', async (t) => {
    let { page, server, shows, subscribed, errors } = await open(t, 'chat', ['chat'])
    let other = await (await page.context().browser()!.newContext()).newPage()
    await other.goto(new URL('/s/chat', server.baseUrl).href)
    await subscribed('chat', 2)

    await page.locator('#text').fill('<b>hi</b>')
    await page.locator('#send').click()
    await shows('#log li', ['<b>hi</b>'])
    await eventually(t, async () => assert.deepEqual(await other.locator('#log li').allInnerTexts(), ['<b>hi</b>']))
    assert.equal(await page.locator('#log b').count(), 0)
    assert.deepEqual(errors, [])
  })

  it('02 notifications: newest first, with a badge on the same topic', async (t) => {
    let { send, shows } = await open(t, 'widgets', ['user'])
    for (let n of [1, 2, 3]) {
      await send('user', `<li>n${n}</li>`, 'prepend', 'notices')
      await send('user', String(n), 'replace', 'badge')
    }
    await shows('#notices li', ['n3', 'n2', 'n1'])
    await shows('#badge', ['3'])
  })

  it('03 counter: the last of many replacements wins', async (t) => {
    let { send, shows } = await open(t, 'widgets', ['counter'])
    for (let n = 1; n <= 200; n++) await send('counter', String(n))
    await shows('#counter', ['200'])
  })

  it('04 dashboard: many regions share one connection', async (t) => {
    let { app, send, shows } = await open(t, 'widgets', ['user', 'counter', 'orders', 'job', 'order'])
    await send('counter', '7')
    await send('order', 'paid', 'replace', 'status')
    await shows('#counter', ['7'])
    await shows('#status', ['paid'])
    assert.equal(app.state.streams, 1)
  })

  it('05 table: rows appended to a <tbody> stay rows', async (t) => {
    let { send, shows } = await open(t, 'widgets', ['orders'])
    await send('orders', '<tr><td>1</td><td>book</td></tr>', 'append', 'rows')
    await send('orders', '<tr><td>2</td><td>pen</td></tr><tr><td>3</td><td>cup</td></tr>', 'append', 'rows')
    await shows('#rows tr td:nth-child(2)', ['book', 'pen', 'cup'])
  })

  it('06 feed: a prepended batch keeps its own order', async (t) => {
    let { send, shows } = await open(t, 'widgets', ['user'])
    await send('user', '<li>old</li>', 'prepend', 'notices')
    await send('user', '<li>a</li><li>b</li>', 'prepend', 'notices')
    await shows('#notices li', ['a', 'b', 'old'])
  })

  it('07 progress: a job updates a bar until done', async (t) => {
    let { page, send } = await open(t, 'widgets', ['job'])
    for (let n = 0; n <= 100; n += 5) await send('job', `<progress max="100" value="${n}"></progress>`, 'replace', 'progress')
    await eventually(t, async () => assert.equal(await page.locator('#progress progress').getAttribute('value'), '100'))
    assert.equal(await page.locator('#progress progress').count(), 1)
  })

  it('08 order status: markup and attributes are replaced', async (t) => {
    let { page, send } = await open(t, 'widgets', ['order'])
    await send('order', '<strong class="paid" data-id="9">paid</strong>', 'replace', 'status')
    await eventually(t, async () => assert.equal(await page.locator('#status strong.paid[data-id="9"]').count(), 1))
  })

  it('09 presence: the list follows people joining and leaving', async (t) => {
    let { send, shows } = await open(t, 'widgets', ['presence'])
    await send('presence', '<li>ana</li><li>bo</li>')
    await shows('#presence li', ['ana', 'bo'])
    await send('presence', '<li>bo</li>')
    await shows('#presence li', ['bo'])
    await send('presence', '')
    await shows('#presence li', [])
  })

  it('10 a server-rendered component with css() keeps its style', async (t) => {
    let { app, page, send } = await open(t, 'widgets', ['styled'])
    await send('styled', await app.styledFragment(), 'append')
    await eventually(t, async () =>
      assert.equal(
        await page.locator('#styled li').evaluate((el: Element) => getComputedStyle(el).color),
        'rgb(1, 2, 3)',
      ),
    )
  })
})

describe('1B composing with Remix', () => {
  it('11 nested <Frame>: the inner list is live', async (t) => {
    let { send, shows } = await open(t, 'nested', ['nested'])
    await send('nested', '<li>x</li>', 'append')
    await shows('#inner li', ['x'])
  })

  it('13 reloading the parent frame keeps one copy and stays live', async (t) => {
    let { app, page, send, shows, subscribed } = await open(t, 'nested', ['nested'])
    app.state.nested.push('x')
    await send('nested', '<li>x</li>', 'append')
    await shows('#inner li', ['x'])
    await page.locator('#reload-outer').click()
    await sleep(500)
    await shows('#inner li', ['x'])
    await subscribed('nested')
    await send('nested', '<li>y</li>', 'append')
    await shows('#inner li', ['x', 'y'])
  })

  it('12 a frame with fallback subscribes once it arrives', async (t) => {
    let { send, shows } = await open(t, 'fallback', ['slow'])
    await send('slow', '<li>late</li>', 'append')
    await shows('#slow li', ['late'])
  })

  it('14+15 client navigation, back and forward, move the subscription', async (t) => {
    let { app, page, send, shows, subscribed, errors } = await open(t, 'first', ['first'])
    await page.evaluate(() => ((window as any).__sameDocument = true))
    await page.locator('#go').click()
    await subscribed('second')
    await subscribed('first', 0)
    await send('second', '<li>2</li>', 'append')
    await shows('#second li', ['2'])
    await page.goBack()
    await subscribed('first')
    await subscribed('second', 0)
    await page.goForward()
    await subscribed('second')
    await subscribed('first', 0)
    assert.equal(await page.evaluate(() => (window as any).__sameDocument), true)
    assert.equal(app.pubSub.getSubscriberCount!(), 1)
    assert.deepEqual(errors, [])
  })

  it('16 patches arriving while a form is being used do not disturb it', async (t) => {
    let { page, send, shows } = await open(t, 'chat', ['chat'])
    await page.locator('#text').fill('typing')
    await send('chat', '<li>from-elsewhere</li>', 'append')
    await shows('#log li', ['from-elsewhere'])
    assert.equal(await page.locator('#text').inputValue(), 'typing')
    await page.locator('#send').click()
    await shows('#log li', ['from-elsewhere', 'typing'])
  })

  it('17 focus and typed text survive patches to other regions', async (t) => {
    let { page, send, shows } = await open(t, 'widgets', ['user', 'counter'])
    await page.locator('#draft').fill('draft')
    await send('user', '<li>n</li>', 'append', 'notices')
    await send('counter', '1')
    await shows('#counter', ['1'])
    assert.equal(await page.locator('#draft').inputValue(), 'draft')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'draft')
  })

  // Hydration needs a script, and the sanitizer removes scripts from ordinary patches. See 18b.
  it('18 a clientEntry sent inside a patch arrives as static markup', async (t) => {
    let { app, page, send } = await open(t, 'widgets', ['island'])
    await send('island', await app.islandFragment())
    await page.locator('#island-button').click()
    await sleep(300)
    assert.equal(await page.locator('#island-button').innerText(), 'clicks:0')
    assert.equal(await page.locator('#island script').count(), 0)
  })

  it('18b a component published as rendered content works, also one the page never loaded', async (t) => {
    let { app, page, subscribed, errors } = await open(t, 'components', ['slot', 'plain'])
    let render = async () => (await app.router.fetch('https://example.com/f/late')).text()
    let becomes = (text: string) => eventually(t, async () => assert.equal(await page.locator('#late').innerText(), text))
    await subscribed('slot')

    await app.broker.publishRendered('slot', 'slot', await render())
    await becomes('first:0')
    await page.locator('#late').click()
    await becomes('first:1')

    // A later render updates the props and keeps what the component holds.
    app.state.label = 'second'
    await app.broker.publishRendered('slot', 'slot', await render())
    await becomes('second:1')
    assert.deepEqual(errors, [])
  })

  it('18c content not published as rendered brings no code', async (t) => {
    let { app, page, send } = await open(t, 'components', ['slot', 'plain'])
    let requested: string[] = []
    page.on('request', (request: any) => request.url().includes('late') && requested.push(request.url()))
    let html = await (await app.router.fetch('https://example.com/f/late')).text()
    await send('slot', html, 'replace', 'slot')
    await page.locator('#late').waitFor()
    await page.locator('#late').click()
    await sleep(500)
    assert.equal(await page.locator('#late').innerText(), 'first:0')
    assert.deepEqual(requested, [])
  })

  it('18d rendered content also hydrates under Trusted Types', async (t) => {
    let csp = "require-trusted-types-for 'script'; trusted-types remix-live-frames remix/multiple-import-maps-polyfill"
    let app = await createScenarioApp({ csp })
    let server = await createTestServer(app.router.fetch)
    let page = await t.serve({
      baseUrl: server.baseUrl,
      async close() {
        await app.close()
        await server.close()
      },
    })
    await page.goto('/s/components')
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!('slot'), 1))
    await app.broker.publishRendered('slot', 'slot', await (await app.router.fetch('https://example.com/f/late')).text())
    await page.locator('#late').click()
    await eventually(t, async () => assert.equal(await page.locator('#late').innerText(), 'first:1'))
  })

  it('19 connectLiveFrame replaces a named frame again and again', async (t) => {
    let { send, shows, errors } = await open(t, 'connected', ['connected'])
    for (let n of [1, 2, 3]) {
      await send('connected', `<p id="panel">v${n}</p>`, 'replace', 'panel')
      await shows('#panel', [`v${n}`])
    }
    assert.deepEqual(errors, [])
  })

  it('19b a region inside a frame keeps receiving replacements', async (t) => {
    let { app, send, shows } = await open(t, 'self', ['self'])
    for (let n of ['v1', 'v2', 'v3']) {
      await send('self', `<p>${n}</p>`)
      await shows('#self p', [n])
    }
    assert.equal(app.pubSub.getSubscriberCount!('self'), 1)
  })

  it('20 two clients on a page are independent', async (t) => {
    let { app, send, shows } = await open(t, 'twoClients', ['one', 'two'])
    await send('one', '<li>1</li>', 'append')
    await send('two', '<li>2</li>', 'append')
    await shows('#one li', ['1'])
    await shows('#two li', ['2'])
    assert.equal(app.state.streams, 2)
  })
})
