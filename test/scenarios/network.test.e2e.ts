import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import * as http from 'node:http'
import * as http2 from 'node:http2'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import * as path from 'node:path'

import * as assert from 'remix/assert'
import { createRequestListener } from 'remix/node-fetch-server'
import { describe, it } from 'remix/test'

import { createScenarioApp, type ScenarioOptions } from './app.tsx'
import { eventually } from '../helpers/eventually.ts'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
type App = Awaited<ReturnType<typeof createScenarioApp>>

/** A real HTTP server whose app can be swapped and whose connections can be cut. */
async function host(app: App, secure?: { key: Buffer; cert: Buffer }) {
  let current = app
  let sockets = new Set<Socket>()
  let fault = { refuse: false, cutStreamAfterBytes: 0, cuts: 0 }
  let listener = createRequestListener((request) => current.fetch(request))
  let handle = (req: any, res: any) => {
    let isStream = String(req.url).startsWith('/_live/')
    if (isStream && fault.refuse) return req.socket.destroy()
    if (isStream && fault.cuts > 0) {
      let sent = 0
      let write = res.write.bind(res)
      let limit = fault.cutStreamAfterBytes
      fault.cuts--
      // Delivers the first `limit` bytes, swallows the rest, then drops the connection.
      res.write = (chunk: any, ...rest: any[]) => {
        if (sent > limit) return true
        sent += chunk.length
        if (sent > limit) setTimeout(() => req.socket.destroy(), 30)
        return write(chunk, ...rest)
      }
    }
    return listener(req, res)
  }
  let server: any = secure ? http2.createSecureServer(secure, handle) : http.createServer(handle)
  server.on(secure ? 'secureConnection' : 'connection', (socket: Socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let cut = () => sockets.forEach((socket) => socket.destroy())

  return {
    baseUrl: `${secure ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`,
    fault,
    cut,
    get app() {
      return current
    },
    async restart(next: App) {
      let previous = current
      current = next
      cut()
      await previous.close()
    },
    async close() {
      cut()
      await current.close()
      server.close()
    },
  }
}

async function open(t: any, name: string, topic?: string, options?: ScenarioOptions) {
  let server = await host(await createScenarioApp(options))
  let page = await t.serve({ baseUrl: server.baseUrl, close: () => server.close() })
  await page.goto(`/s/${name}`)
  await page.locator('[data-ready]').waitFor({ state: 'attached' })
  let subscribed = (count = 1) =>
    eventually(t, () => assert.equal(server.app.pubSub.getSubscriberCount!(topic), count))
  if (topic) await subscribed()
  let add = async (item: string) => {
    server.app.state.durable.push(item)
    await server.app.broker.publishUnsafeHtml(topic!, topic!, `<li>${item}</li>`, { mode: 'append' })
  }
  let shows = (expected: string[], target = page) =>
    eventually(t, async () =>
      assert.deepEqual(await target.locator(`#${topic} li`).allInnerTexts(), expected),
    )
  return { server, page, add, shows, subscribed }
}

describe('1C network and lifecycle', () => {
  it('21 server restart: the region reloads once and stays live', async (t) => {
    let { server, page, add, shows, subscribed } = await open(t, 'durable', 'durable')
    await add('before')
    await shows(['before'])

    let next = await createScenarioApp()
    next.state.durable.push('before', 'during-restart')
    await server.restart(next)
    await subscribed()
    await shows(['before', 'during-restart'])
    await add('after')
    await shows(['before', 'during-restart', 'after'])

    server.cut()
    await sleep(500)
    await subscribed()
    assert.equal(await page.evaluate(() => (window as any).__resyncs), 1)
  })

  it('22 offline and back: what was missed appears once', async (t) => {
    let { server, page, add, shows, subscribed } = await open(t, 'durable', 'durable')
    await add('before')
    await shows(['before'])

    server.fault.refuse = true
    await page.context().setOffline(true)
    server.cut()
    await subscribed(0)
    await add('while-offline')
    await sleep(500)
    await page.context().setOffline(false)
    server.fault.refuse = false

    await subscribed()
    await add('after')
    await shows(['before', 'while-offline', 'after'])
  })

  it('23 a frozen background tab catches up when it resumes', async (t) => {
    let { page, add, shows } = await open(t, 'durable', 'durable')
    // Needs the Chrome DevTools Protocol.
    if (page.context().browser()!.browserType().name() !== 'chromium') return
    let cdp = await page.context().newCDPSession(page)
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
    for (let n of ['1', '2', '3']) await add(n)
    await sleep(500)
    await cdp.send('Page.setWebLifecycleState', { state: 'active' })
    await shows(['1', '2', '3'])
  })

  it('24 503: retries back off, stop at maxRetries, and recover when allowed again', async (t) => {
    let { server, page, subscribed } = await open(t, 'guarded', 'guarded')
    server.app.state.deny = 503
    server.app.state.streams = 0
    server.cut()
    await sleep(1500)
    // 50, 100, then 200 ms apart: far fewer than a fixed 50 ms loop would make.
    assert.ok(server.app.state.streams < 14, String(server.app.state.streams))
    // A slow machine may need longer than that to get past the first delays.
    await eventually(t, () => assert.ok(server.app.state.streams > 3, String(server.app.state.streams)))
    server.app.state.deny = 0
    await subscribed()

    await page.goto('/s/guardedLimit')
    await subscribed()
    server.app.state.deny = 503
    server.app.state.streams = 0
    server.cut()
    await eventually(t, async () => assert.equal(await page.locator('body').getAttribute('data-status'), 'closed'))
    await sleep(600)
    // Three retries, and one request asking why the first one was refused.
    assert.ok(server.app.state.streams <= 5, String(server.app.state.streams))
  })

  it('24b a disconnected user who is no longer allowed stops retrying', async (t) => {
    let { server, page, add, subscribed } = await open(t, 'guarded', 'guarded', { keyed: true })
    server.app.state.deny = 403
    server.app.state.streams = 0
    await server.app.broker.disconnect('tester')
    await subscribed(0)
    await eventually(t, async () => assert.equal(await page.locator('body').getAttribute('data-status'), 'closed'))
    await add('secret')
    await sleep(600)
    // The browser's own retry and the request asking why.
    assert.equal(server.app.state.streams, 2)
    assert.equal(await page.locator('text=secret').count(), 0)
  })

  it('24c the page shows that it stopped being live, without code of its own', async (t) => {
    let { server, page, subscribed } = await open(t, 'indicator', 'indicator')
    let status = () => page.locator('#status').getAttribute('data-live-status')
    let becomes = (value: string) => eventually(t, async () => assert.equal(await status(), value))
    await becomes('open')
    server.fault.refuse = true
    server.cut()
    await becomes('reconnecting')
    server.fault.refuse = false
    await subscribed()
    await becomes('open')
    await page.evaluate(() => ((window as any).__marker = document.querySelector('#status')))
    await page.locator('#reload-status').click()
    await sleep(600)
    assert.equal(await status(), 'open')
  })

  it('24d Trusted Types: updates apply, and a resync still brings the screen up to date', async (t) => {
    let csp = "require-trusted-types-for 'script'; trusted-types remix-live-frames remix/multiple-import-maps-polyfill"
    let { server, page, add, shows, subscribed } = await open(t, 'durable', 'durable', { csp })
    let errors: string[] = []
    page.on('pageerror', (error: Error) => errors.push(error.message))
    await add('before')
    await shows(['before'])
    assert.deepEqual(errors, [])

    let enforced = await page.evaluate(() => {
      try {
        document.createElement('template').innerHTML = 'x'
        return false
      } catch {
        return true
      }
    })
    if (page.context().browser()!.browserType().name() === 'chromium') assert.equal(enforced, true)
    await page.evaluate(() => ((window as any).__beforeRestart = true))
    let next = await createScenarioApp({ csp })
    next.state.durable.push('before', 'during-restart')
    await server.restart(next)
    // Where the policy is enforced, Remix cannot write the reloaded frame and the whole page loads again.
    if (enforced) await page.waitForFunction(() => !(window as any).__beforeRestart)
    await page.locator('[data-ready]').waitFor({ state: 'attached' })
    await sleep(500)
    await subscribed()
    await shows(['before', 'during-restart'])
    await add('after')
    await shows(['before', 'during-restart', 'after'])
  })

  it('25 updates arrive immediately behind compression()', async (t) => {
    let { server, page, add } = await open(t, 'durable', 'durable', { compress: true })
    let response = await page.request.get(`${server.baseUrl}/s/durable`)
    assert.ok(response.headers()['content-encoding'], 'compression is active')
    await add('one')
    await page.locator('#durable >> text=one').waitFor({ timeout: 2000 })
  })

  // Limit: browsers allow six HTTP/1.1 connections per origin, and each tab holds one.
  it('26 HTTP/1.1: a seventh tab cannot load while six hold streams', async (t) => {
    let { server, page, subscribed } = await open(t, 'durable', 'durable')
    // The six tabs share one context, and so one connection pool. The first page has a pool of its own and
    // stays where it is, as one more subscriber: waiting for it to be gone failed on a busy CI runner.
    let context = await page.context().browser()!.newContext()
    t.after(() => context.close())
    let tabs = []
    for (let n = 1; n <= 6; n++) {
      let tab = await context.newPage()
      await tab.goto(`${server.baseUrl}/s/durable`)
      tabs.push(tab)
      await subscribed(n + 1)
    }
    let seventh = await context.newPage()
    await assert.rejects(() => seventh.goto(`${server.baseUrl}/s/durable`, { timeout: 2500 }))
  })

  it('27 HTTP/2: eight tabs all stay live', async (t) => {
    let dir = mkdtempSync(path.join(tmpdir(), 'rlf-tls-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' })
    let app = await createScenarioApp()
    let server = await host(app, { key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) })
    let first = await t.serve({ baseUrl: server.baseUrl, close: () => server.close() })
    let context = await first.context().browser()!.newContext({ ignoreHTTPSErrors: true })
    t.after(() => context.close())

    let tabs = []
    for (let n = 1; n <= 8; n++) {
      let tab = await context.newPage()
      await tab.goto(`${server.baseUrl}/s/durable`, { timeout: 5000 })
      tabs.push(tab)
      await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!('durable'), n))
    }
    await app.broker.publishUnsafeHtml('durable', 'durable', '<li>all</li>', { mode: 'append' })
    for (let tab of tabs) await tab.locator('#durable >> text=all').waitFor()
  })

  it('28 quick mounting and unmounting leaves exactly one subscription', async (t) => {
    let { server, page, subscribed } = await open(t, 'toggler', 'toggled')
    for (let n = 0; n < 40; n++) await page.locator('#toggle').click()
    await subscribed()
    await sleep(300)
    assert.equal(server.app.pubSub.getSubscriberCount!(), 1)
    await server.app.broker.publishUnsafeHtml('toggled', 'toggled', '<li>once</li>', { mode: 'append' })
    await sleep(300)
    assert.deepEqual(await page.locator('#toggled li').allInnerTexts(), ['once'])
  })

  it('29 connections cut during replay lose and repeat nothing', async (t) => {
    let { server, page, add, shows, subscribed } = await open(t, 'durable', 'durable')
    await add('start')
    await shows(['start'])
    server.fault.refuse = true
    server.cut()
    await subscribed(0)
    let expected = ['start']
    for (let n = 1; n <= 150; n++) {
      expected.push(`item-${n}`)
      await add(`item-${n}`)
    }
    server.fault.cutStreamAfterBytes = 3000
    server.fault.cuts = 4
    server.fault.refuse = false
    // Firefox waits longer between native retries than `retry:` asks, so allow more time.
    await page.locator('#durable >> text=item-150').waitFor({ timeout: 20_000 })
    await shows(expected)
    assert.equal(server.fault.cuts, 0, 'every cut happened')
  })

  // Limit: the first connection has no resume point.
  it('30 a patch published before the first connection never arrives', async (t) => {
    let app = await createScenarioApp()
    app.state.streamDelayMs = 800
    let server = await host(app)
    let page = await t.serve({ baseUrl: server.baseUrl, close: () => server.close() })
    await page.goto('/s/durable')
    await page.locator('[data-ready]').waitFor({ state: 'attached' })
    await app.broker.publishUnsafeHtml('durable', 'durable', '<li>too-early</li>', { mode: 'append' })
    await eventually(t, () => assert.equal(app.pubSub.getSubscriberCount!('durable'), 1))
    await app.broker.publishUnsafeHtml('durable', 'durable', '<li>later</li>', { mode: 'append' })
    await page.locator('#durable >> text=later').waitFor()
    assert.deepEqual(await page.locator('#durable li').allInnerTexts(), ['later'])
  })
})
