import * as path from 'node:path'

import { createAssetServer } from 'remix/assets'
import { Frame } from 'remix/component'
import type { RemixNode } from 'remix/component'
import { ImportMap, renderToString } from 'remix/component/server'
import { html } from 'remix/html-template'
import { compression } from 'remix/middleware/compression'
import { render } from 'remix/middleware/render'
import { createRouter } from 'remix/router'

import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
} from '../../src/server/index.ts'
import * as ui from './public/components.tsx'
import { Late } from './public/late.tsx'

export interface ScenarioOptions {
  /** Put `compression()` in front of every response, the stream included. */
  compress?: boolean
  /** Identify every stream as the user `tester`. */
  keyed?: boolean
  /** `Content-Security-Policy` of the pages. */
  csp?: string
}

export async function createScenarioApp(options: ScenarioOptions = {}) {
  let pubSub = createMemoryPubSub({ maxHistoryPerChannel: 200 })
  let broker = createLiveFrameBroker({ pubSub, defaultRetryMs: 60, retryJitterRatio: 0, maxPatchBytes: null })
  let assets = createAssetServer({
    basePath: '/assets',
    rootDir: path.resolve(import.meta.dirname, '../..'),
    mounts: { src: 'src', test: 'test', npm: 'node_modules' },
    allowFiles: ['src/client/**', 'src/shared/**', 'test/scenarios/public/**', 'test/e2e/fixture/public/**'],
    allowPackages: ['remix'],
    watch: false,
  })
  let entry = await assets.getScriptEntry('test/e2e/fixture/public/entry.ts')
  let state = {
    chat: [] as string[],
    nested: [] as string[],
    durable: [] as string[],
    streams: 0,
    /** Label of the component served by `/f/late`. */
    label: 'first',
    /** Answer for the stream endpoint instead of streaming, for example 403. */
    deny: 0,
    /** Delay before the stream opens, in milliseconds. */
    streamDelayMs: 0,
  }

  let renderer = render({ assets })
  let router = createRouter({ middleware: [renderer] })
  let compress = compression()

  let pages: Record<string, () => RemixNode> = {
    chat: () => <ui.Chat items={[...state.chat]} />,
    widgets: () => <ui.Widgets />,
    nested: () => <Frame src="/f/outer" />,
    fallback: () => <Frame src="/f/slow" fallback={<p id="loading">loading</p>} />,
    self: () => <Frame src="/f/self" />,
    components: () => (
      <main>
        <Frame name="slot" src="/f/panel" />
        <ui.ComponentSlot />
        <ui.Single topic="plain" />
      </main>
    ),
    connected: () => (
      <main>
        <Frame name="target" src="/f/panel" />
        <ui.Connector />
      </main>
    ),
    first: () => (
      <main>
        <a id="go" href="/s/second">
          go
        </a>
        <ui.Single topic="first" />
      </main>
    ),
    second: () => (
      <main>
        <a id="back" href="/s/first">
          back
        </a>
        <ui.Single topic="second" />
      </main>
    ),
    durable: () => <Frame src="/f/durable" />,
    indicator: () => <Frame src="/f/indicator" />,
    guarded: () => <ui.Guarded maxRetries={null} />,
    guardedLimit: () => <ui.Guarded maxRetries={3} />,
    toggler: () => <ui.Toggler />,
    twoClients: () => (
      <main>
        <ui.Single topic="one" />
        <ui.Single topic="two" />
      </main>
    ),
  }
  let frames: Record<string, () => RemixNode> = {
    outer: () => <ui.Outer />,
    late: () => <Late label={state.label} />,
    inner: () => <ui.InnerList items={[...state.nested]} />,
    slow: () => <ui.Single topic="slow" />,
    self: () => <ui.SelfPanel />,
    panel: () => <p id="panel">initial</p>,
    durable: () => <ui.Durable items={[...state.durable]} />,
    indicator: () => <ui.Indicator />,
  }

  router.get('/assets/*path', async (context) =>
    (await assets.fetch(context.request)) ?? new Response('Not Found', { status: 404 }),
  )
  router.get('/s/:name', async (context) => {
    let cursor = context.params.name === 'resumed' ? await broker.cursor() : null
    if (!pages[context.params.name] && context.params.name !== 'resumed') {
      return new Response('Not Found', { status: 404 })
    }
    let response = await context.render(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <link rel="icon" href="data:," />
          <title>{context.params.name}</title>
          <ImportMap value={entry.importMap} />
          <script type="module" src={entry.href}></script>
        </head>
        <body>
          {context.params.name === 'resumed' ? <ui.Resumed cursor={cursor} /> : pages[context.params.name]!()}
        </body>
      </html>,
    )
    if (options.csp) response.headers.set('Content-Security-Policy', options.csp)
    return response
  })
  router.get('/f/:name', async (context) => {
    if (context.params.name === 'slow') await new Promise((resolve) => setTimeout(resolve, 400))
    return context.render(frames[context.params.name]!())
  })
  router.post('/messages', async (context) => {
    let text = String((await context.request.formData()).get('text'))
    state.chat.push(text)
    await broker.publishHtml('chat', 'chat', html`<li>${text}</li>`, { mode: 'append' })
    return new Response(null, { status: 204 })
  })
  let stream = createLiveFramesHandler(broker, options.keyed ? { connectionKey: () => 'tester' } : undefined)
  router.get('/_live/frames', async (context) => {
    state.streams++
    if (state.deny) return new Response('denied', { status: state.deny })
    if (state.streamDelayMs) await new Promise((resolve) => setTimeout(resolve, state.streamDelayMs))
    return stream(context)
  })

  let fetch = async (request: Request): Promise<Response> => {
    if (!options.compress) return router.fetch(request)
    let response = await compress({ request, headers: request.headers, method: request.method } as any, () =>
      router.fetch(request),
    )
    return response as Response
  }

  return {
    fetch,
    router,
    broker,
    pubSub,
    state,
    styledFragment: () => renderToString(<ui.Styled />),
    islandFragment: () => renderToString(<ui.Island />, { resolveClientEntry: undefined } as any),
    async close() {
      await broker.close()
      await assets.close()
    },
  }
}
