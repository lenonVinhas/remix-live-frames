import { get, route } from 'remix/routes'

export const routes = route({
  assets: get('/assets/*path'),
  multiplex: get('/multiplex'),
  resyncPage: get('/resync'),
  statusFrame: get('/frames/status'),
  togglePage: get('/toggle'),
  liveStream: get('/_live/frames'),
})
