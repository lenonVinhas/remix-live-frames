import * as http from 'node:http'
import { createRequestListener } from 'remix/node-fetch-server'
import { createApp } from './app.mjs'

let options = process.env.HEARTBEAT ? { defaultHeartbeatMs: Number(process.env.HEARTBEAT) } : {}
http.createServer(createRequestListener(createApp(options))).listen(Number(process.env.PORT), '127.0.0.1')
