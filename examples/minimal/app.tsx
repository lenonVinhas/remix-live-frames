import { existsSync } from 'node:fs'
import * as path from 'node:path'

import { createAssetServer } from 'remix/assets'
import { Frame } from 'remix/component'
import { ImportMap } from 'remix/component/server'
import { html } from 'remix/html-template'
import { render } from 'remix/middleware/render'
import { createRouter } from 'remix/router'

import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  createMemoryPubSub,
  liveFramesMiddleware,
} from '../../src/server/index.ts'
import { LiveMessageForm, LiveMessageList } from './public/live-messages.tsx'
import { routes } from './routes.ts'

export const MAX_MESSAGE_LENGTH = 200

function resolveAssetConfig() {
  let packageRoot = path.resolve(import.meta.dirname, '../..')
  let standaloneModules = path.join(packageRoot, 'node_modules/remix')
  let monorepoRoot = path.resolve(packageRoot, '../..')
  let useMonorepoRoot =
    !existsSync(standaloneModules) && existsSync(path.join(monorepoRoot, 'node_modules/remix'))

  let rootDir = useMonorepoRoot ? monorepoRoot : packageRoot
  let pkgPrefix = useMonorepoRoot ? path.relative(monorepoRoot, packageRoot).replace(/\\/g, '/') : ''
  let joinPkg = (subpath: string) => (pkgPrefix ? `${pkgPrefix}/${subpath}` : subpath)

  return {
    rootDir,
    entryFile: joinPkg('examples/minimal/public/entry.ts'),
    assetServer: createAssetServer({
      basePath: '/assets',
      rootDir,
      mounts: {
        src: joinPkg('src'),
        examples: joinPkg('examples'),
        npm: 'node_modules',
      },
      allowFiles: [
        joinPkg('src/client/**'),
        joinPkg('src/shared/**'),
        joinPkg('examples/minimal/routes.ts'),
        joinPkg('examples/minimal/public/**'),
      ],
      allowPackages: ['remix'],
      denyFiles: [joinPkg('**/*.test.*')],
      watch: false,
    }),
  }
}

export interface MinimalAppOptions {
  readonly maxHistoryPerChannel?: number
  readonly retryMs?: number
}

/**
 * Minimal SSR + Browser Hydration + SSE integration app.
 * Uses `createAssetServer` from `remix/assets` to serve `clientEntry(import.meta.url, ...)`
 * bundles and Remix browser runtime scripts cleanly.
 */
export function createMinimalApp(options: MinimalAppOptions = {}) {
  let pubSub = createMemoryPubSub({
    maxHistoryPerChannel: options.maxHistoryPerChannel ?? 100,
  })
  let broker = createLiveFrameBroker({
    pubSub,
    defaultHeartbeatMs: 15_000,
    defaultRetryMs: options.retryMs ?? 3_000,
  })
  let { assetServer, entryFile } = resolveAssetConfig()
  let scriptEntryPromise = assetServer.getScriptEntry(entryFile)
  let messages: string[] = ['Welcome to remix-live-frames!']

  let router = createRouter({
    middleware: [render({ assets: assetServer }), liveFramesMiddleware(broker)],
  })

  router.get(
    routes.assets,
    async (context) =>
      (await assetServer.fetch(context.request)) ?? new Response('Not Found', { status: 404 }),
  )

  router.get(routes.home, async (context) => {
    let { href, importMap, preloads } = await scriptEntryPromise
    return context.render(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <link rel="icon" href="data:," />
          <title>remix-live-frames — Minimal Example</title>
          <ImportMap value={importMap} />
          {preloads.map((preloadHref) => (
            <link key={preloadHref} rel="modulepreload" href={preloadHref} />
          ))}
          <script type="module" src={href}></script>
        </head>
        <body>
          <main>
            <h1>Live Messages</h1>
            <LiveMessageForm maxLength={MAX_MESSAGE_LENGTH} />
            <section aria-live="polite">
              <Frame name="messages" src={routes.messagesFrame.href()} />
            </section>
          </main>
        </body>
      </html>,
    )
  })

  router.get(routes.messagesFrame, (context) =>
    context.render(<LiveMessageList initialMessages={messages} />),
  )

  router.post(routes.publishMessage, async (context) => {
    let formData = await context.request.formData()
    let rawMessage = String(formData.get('message') ?? '').trim()
    if (!rawMessage || rawMessage.length > MAX_MESSAGE_LENGTH) {
      return new Response('Invalid message length', { status: 400 })
    }

    messages.push(rawMessage)
    await context.liveFrames.publishHtml('chat', 'messages', html`<li>${rawMessage}</li>`, {
      mode: 'append',
    })

    return new Response(null, { status: 204 })
  })

  router.get(routes.liveStream, createLiveFramesHandler())

  async function close(): Promise<void> {
    await broker.close()
    await assetServer.close()
  }

  return { router, broker, pubSub, assets: assetServer, messages, close }
}
