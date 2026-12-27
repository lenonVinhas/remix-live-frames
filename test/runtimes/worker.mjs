// The obvious way: one broker per isolate, created at module scope.
import { createApp } from './app.mjs'

let fetch = createApp()
export default { fetch: (request) => fetch(request) }
