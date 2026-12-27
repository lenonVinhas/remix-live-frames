import { createApp } from './app.mjs'

let options = process.env.HEARTBEAT ? { defaultHeartbeatMs: Number(process.env.HEARTBEAT) } : {}
Bun.serve({ port: Number(process.env.PORT), hostname: '127.0.0.1', fetch: createApp(options) })
