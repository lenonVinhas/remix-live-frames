import { get, post, route } from 'remix/routes'

export const routes = route({
  assets: get('/assets/*path'),
  home: get('/'),
  messagesFrame: get('/frames/messages'),
  publishMessage: post('/messages'),
  liveStream: get('/_live/frames'),
})
