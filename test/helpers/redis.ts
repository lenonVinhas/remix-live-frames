// A throwaway redis-server and a minimal RESP client, enough to test the Redis example.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import * as net from 'node:net'
import { tmpdir } from 'node:os'
import * as path from 'node:path'

import type { RedisConnections } from '../../examples/redis-pubsub/pubsub.ts'

export const hasRedis = spawnSync('redis-server', ['--version']).status === 0

/** Parses one reply from `buffer`, or returns `undefined` if it is not complete yet. */
function parse(buffer: Buffer, at: number): [unknown, number] | undefined {
  let end = buffer.indexOf('\r\n', at)
  if (end < 0) return
  let type = String.fromCharCode(buffer[at]!)
  let line = buffer.toString('utf8', at + 1, end)
  let next = end + 2
  if (type === '+') return [line, next]
  if (type === ':') return [Number(line), next]
  if (type === '-') return [new Error(line), next]
  if (type === '$') {
    let size = Number(line)
    if (size < 0) return [null, next]
    if (buffer.length < next + size + 2) return
    return [buffer.toString('utf8', next, next + size), next + size + 2]
  }
  let items: unknown[] = []
  for (let n = 0; n < Number(line); n++) {
    let item = parse(buffer, next)
    if (!item) return
    items.push(item[0])
    next = item[1]
  }
  return [items, next]
}

async function open(port: number, onReply: (reply: unknown) => void, onClose: () => void) {
  let socket = net.connect(port, '127.0.0.1')
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject))
  socket.on('error', () => {})
  socket.once('close', onClose)
  let pending = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk])
    let reply
    while ((reply = parse(pending, 0))) {
      pending = pending.subarray(reply[1])
      onReply(reply[0])
    }
  })
  let send = (args: string[]) =>
    socket.write(`*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join(''))
  return { send, close: () => (socket.off('close', onClose), socket.destroy()) }
}

type Connection = Awaited<ReturnType<typeof open>>

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function startRedis() {
  let port = await new Promise<number>((resolve) => {
    let probe = net.createServer().listen(0, '127.0.0.1', () => {
      let { port } = probe.address() as net.AddressInfo
      probe.close(() => resolve(port))
    })
  })
  let dir = mkdtempSync(path.join(tmpdir(), 'rlf-redis-'))
  let spawnServer = () =>
    spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--dir', dir], {
      stdio: 'ignore',
    })
  let server = spawnServer()
  let stopped = false
  let closers = new Set<Connection>()
  let droppers = new Set<() => void>()

  /** A connection that opens again when lost, as Redis client libraries do. */
  async function lasting(onReply: (reply: unknown) => void, onOpen: (link: Connection) => void, onLost: () => void) {
    let link: Connection | undefined
    async function connect(): Promise<void> {
      for (let attempt = 0; !stopped; attempt++) {
        try {
          link = await open(port, onReply, () => {
            closers.delete(link!)
            link = undefined
            onLost()
            if (!stopped) void connect()
          })
          closers.add(link)
          onOpen(link)
          return
        } catch (error) {
          if (attempt > 200) throw error
          await sleep(25)
        }
      }
    }
    await connect()
    return () => link
  }

  async function connections(): Promise<RedisConnections> {
    let waiting: Array<{ resolve: (reply: unknown) => void; reject: (error: unknown) => void }> = []
    let commands = await lasting(
      (reply) => {
        let next = waiting.shift()
        if (reply instanceof Error) next?.reject(reply)
        else next?.resolve(reply)
      },
      () => {},
      () => waiting.splice(0).forEach((command) => command.reject(new Error('Redis connection lost'))),
    )
    let reconnected: Array<() => void> = []
    return {
      command(...args) {
        return new Promise((resolve, reject) => {
          let link = commands()
          if (!link) return reject(new Error('Redis is not connected'))
          waiting.push({ resolve, reject })
          link.send(args)
        })
      },
      async psubscribe(pattern, listener) {
        let confirmations = 0
        let confirmed!: () => void
        let ready = new Promise<void>((resolve) => (confirmed = resolve))
        let subscriber = await lasting(
          (reply) => {
            let [kind, , channel, message] = reply as string[]
            if (kind === 'psubscribe') {
              if (confirmations++ === 0) confirmed()
              else for (let notify of reconnected) notify()
            }
            if (kind === 'pmessage') listener(channel!, message!)
          },
          (link) => link.send(['PSUBSCRIBE', pattern]),
          () => {},
        )
        droppers.add(() => subscriber()?.close())
        await ready
      },
      onReconnect(listener) {
        reconnected.push(listener)
      },
    }
  }

  async function kill(): Promise<void> {
    let exited = new Promise((resolve) => server.once('exit', resolve))
    server.kill()
    await exited
  }

  return {
    connections,
    /** Cuts every connection from the server side. */
    async dropConnections() {
      let admin = await open(port, () => {}, () => {})
      admin.send(['CLIENT', 'KILL', 'TYPE', 'pubsub'])
      admin.send(['CLIENT', 'KILL', 'TYPE', 'normal', 'SKIPME', 'yes'])
      await sleep(100)
      admin.close()
    },
    /** Restarts the server, which keeps nothing. */
    async restart() {
      await kill()
      await sleep(200)
      server = spawnServer()
    },
    stop() {
      stopped = true
      for (let link of closers) link.close()
      server.kill()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
