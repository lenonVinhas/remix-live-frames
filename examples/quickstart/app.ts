import { html } from 'remix/html-template'
import { createRouter } from 'remix/router'
import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  liveFramesMiddleware,
} from '../../src/server/index.ts'

export function createQuickstartRouter() {
  let broker = createLiveFrameBroker()
  let router = createRouter({
    middleware: [liveFramesMiddleware(broker)],
  })

  router.get('/_live/frames', createLiveFramesHandler())

  router.post('/messages', async (context) => {
    await context.liveFrames.publishHtml('chat', 'messages', html`<li>Hello!</li>`, {
      mode: 'append',
    })
    return new Response(null, { status: 204 })
  })

  return { router, broker }
}
