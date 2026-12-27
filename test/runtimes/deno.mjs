import { createApp } from './app.mjs'

let heartbeat = Deno.env.get('HEARTBEAT')
let options = heartbeat ? { defaultHeartbeatMs: Number(heartbeat) } : {}
Deno.serve({ port: Number(Deno.env.get('PORT')), hostname: '127.0.0.1' }, createApp(options))
