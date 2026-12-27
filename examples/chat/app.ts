import { html } from 'remix/html-template'
import { createRouter } from 'remix/router'
import { get, post, route } from 'remix/routes'

import {
  createLiveFrameBroker,
  createLiveFramesHandler,
  liveFramesMiddleware,
} from '../../src/server/index.ts'

export const routes = route({
  liveStream: get('/_live/frames'),
  sendMessage: post('/rooms/:room/messages'),
})

function parseAllowedRooms(headerValue: string | null): Set<string> {
  if (!headerValue) return new Set()
  return new Set(
    headerValue
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .map((room) => (room.startsWith('room:') ? room : `room:${room}`)),
  )
}

export function createChatApp() {
  let broker = createLiveFrameBroker({ defaultHeartbeatMs: 15_000, defaultRetryMs: 3_000 })
  let router = createRouter({
    middleware: [liveFramesMiddleware(broker)],
  })

  router.get(
    routes.liveStream,
    createLiveFramesHandler(undefined, {
      maxTopics: 8,
      authorize(context, topics) {
        let allowed = parseAllowedRooms(context.headers.get('x-chat-rooms'))
        return topics.every((topic) => allowed.has(topic))
      },
    }),
  )

  router.post(routes.sendMessage, async (context) => {
    let room = context.params.room.trim()
    if (!room) {
      return new Response('Missing room', { status: 400 })
    }

    let formData = await context.request.formData()
    let author = String(formData.get('author') ?? 'anonymous').trim() || 'anonymous'
    let text = String(formData.get('text') ?? '').trim()
    if (!text) {
      return new Response('Message text is required', { status: 400 })
    }

    let topic = `room:${room}`
    await context.liveFrames.publishHtml(
      topic,
      `messages-${room}`,
      html`<li><strong>${author}:</strong> ${text}</li>`,
      { mode: 'append' },
    )

    return new Response(null, { status: 204 })
  })

  return { router, broker }
}
