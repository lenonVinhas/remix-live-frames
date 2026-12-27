// One server app for every runtime, built on the compiled package, as an application would use it.
import { createRouter } from 'remix/router'

import { createLiveFrameBroker, createLiveFramesHandler, createMemoryPubSub } from '../../dist/server/index.js'

export function createApp(brokerOptions) {
  let pubSub = createMemoryPubSub()
  let broker = createLiveFrameBroker({ pubSub, ...brokerOptions })
  let stream = createLiveFramesHandler(broker)
  let router = createRouter()
  router.get('/_live/frames', (context) => stream(context))
  router.get('/count', () => new Response(String(pubSub.getSubscriberCount())))
  router.get('/publish', async (context) => {
    let patch = await broker.publishUnsafeHtml(
      context.url.searchParams.get('topic'),
      'box',
      context.url.searchParams.get('html'),
    )
    return new Response(patch.id)
  })
  return (request) => router.fetch(request)
}
