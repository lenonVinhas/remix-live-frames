import { existsSync } from 'node:fs'
import * as path from 'node:path'

import { createAssetServer } from 'remix/assets'
import { Frame } from 'remix/component'
import type { RemixNode } from 'remix/component'
import { ImportMap } from 'remix/component/server'
import { render } from 'remix/middleware/render'
import { createRouter, type RouterContext } from 'remix/router'

import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
  liveFramesMiddleware,
} from '../../../src/server/index.ts'
import { DocList, MultiplexDashboard, ResyncStatusPanel, ToggleLivePanel } from './public/panels.tsx'
import { routes } from './routes.ts'

function resolveFixtureAssetConfig() {
  let packageRoot = path.resolve(import.meta.dirname, '../../..')
  let standaloneModules = path.join(packageRoot, 'node_modules/remix')
  let monorepoRoot = path.resolve(packageRoot, '../..')
  let useMonorepoRoot =
    !existsSync(standaloneModules) && existsSync(path.join(monorepoRoot, 'node_modules/remix'))

  let rootDir = useMonorepoRoot ? monorepoRoot : packageRoot
  let pkgPrefix = useMonorepoRoot ? path.relative(monorepoRoot, packageRoot).replace(/\\/g, '/') : ''
  let joinPkg = (subpath: string) => (pkgPrefix ? `${pkgPrefix}/${subpath}` : subpath)

  return {
    entryFile: joinPkg('test/e2e/fixture/public/entry.ts'),
    assetServer: createAssetServer({
      basePath: '/assets',
      rootDir,
      mounts: {
        src: joinPkg('src'),
        test: joinPkg('test'),
        npm: 'node_modules',
      },
      allowFiles: [
        joinPkg('src/client/**'),
        joinPkg('src/shared/**'),
        joinPkg('test/e2e/fixture/routes.ts'),
        joinPkg('test/e2e/fixture/public/**'),
      ],
      allowPackages: ['remix'],
      denyFiles: [joinPkg('**/*.test.*')],
      watch: false,
    }),
  }
}

export function createE2eFixtureApp(options: { maxHistoryPerChannel?: number } = {}) {
  let pubSub = createMemoryPubSub({
    maxHistoryPerChannel: options.maxHistoryPerChannel ?? 50,
  })
  let broker = createLiveFrameBroker({
    pubSub,
    defaultRetryMs: 60,
  })
  let { assetServer, entryFile } = resolveFixtureAssetConfig()
  let scriptEntryPromise = assetServer.getScriptEntry(entryFile)

  let streamRequests: string[] = []
  let activeStreamAborters = new Set<AbortController>()
  let statusState = { revision: 1, label: 'initial' }

  let router = createRouter({
    middleware: [render({ assets: assetServer }), liveFramesMiddleware(broker)],
  })

  async function renderDocument(
    context: RouterContext<typeof router>,
    title: string,
    body: RemixNode,
  ) {
    let { href, importMap, preloads } = await scriptEntryPromise
    return context.render(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <link rel="icon" href="data:," />
          <title>{title}</title>
          <ImportMap value={importMap} />
          {preloads.map((preloadHref) => (
            <link key={preloadHref} rel="modulepreload" href={preloadHref} />
          ))}
          <script type="module" src={href}></script>
        </head>
        <body>{body}</body>
      </html>,
    )
  }

  router.get(
    routes.assets,
    async (context) =>
      (await assetServer.fetch(context.request)) ?? new Response('Not Found', { status: 404 }),
  )

  router.get(routes.multiplex, (context) =>
    renderDocument(
      context,
      'Multiplex Test',
      <MultiplexDashboard initialAlpha="alpha-init" initialBeta={['beta-init']} />,
    ),
  )

  router.get(routes.resyncPage, (context) =>
    renderDocument(
      context,
      'Resync Frame Test',
      <main>
        <Frame name="status-frame" src={routes.statusFrame.href()} />
      </main>,
    ),
  )

  router.get(routes.statusFrame, (context) =>
    context.render(
      <ResyncStatusPanel revision={statusState.revision} label={statusState.label} />,
    ),
  )

  router.get(routes.docPage, (context) =>
    renderDocument(
      context,
      'List Frame Test',
      <main>
        <Frame src={routes.docFrame.href()} />
      </main>,
    ),
  )

  router.get(routes.docFrame, (context) => context.render(<DocList items={[...docItems]} />))

  router.get(routes.togglePage, (context) =>
    renderDocument(context, 'Toggle Cleanup Test', <ToggleLivePanel />),
  )

  let docItems = ['one']
  let innerSseHandler = createLiveFramesHandler()
  router.get(routes.liveStream, (context) => {
    streamRequests.push(context.url.search)
    let controller = new AbortController()
    activeStreamAborters.add(controller)

    let requestSignal = context.request.signal
    let onAbort = () => controller.abort()
    if (requestSignal.aborted) {
      controller.abort()
    } else {
      requestSignal.addEventListener('abort', onAbort, { once: true })
    }

    let wrappedRequest = new Request(context.request, { signal: controller.signal })
    let proxiedContext = new Proxy(context, {
      get(target, prop) {
        if (prop === 'request') return wrappedRequest
        let value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    return innerSseHandler(proxiedContext)
  })

  function forceDropAllStreams() {
    for (let controller of activeStreamAborters) {
      controller.abort()
    }
    activeStreamAborters.clear()
  }

  async function close() {
    forceDropAllStreams()
    await broker.close()
    await assetServer.close()
  }

  return {
    router,
    broker,
    pubSub,
    statusState,
    docItems,
    streamRequests,
    forceDropAllStreams,
    close,
  }
}
