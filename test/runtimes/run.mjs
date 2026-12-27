// Usage: node test/runtimes/run.mjs [node] [bun] [deno] [workers]
// Starts the app on each runtime and drives it with smoke.mjs. Needs `npm run build` first.
// `BUN`, `DENO` and `WRANGLER` name the executables; wrangler defaults to `npx wrangler@4`.
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const commands = {
  node: () => [process.execPath, [join(here, 'node.mjs')]],
  bun: () => [process.env.BUN ?? 'bun', [join(here, 'bun.mjs')]],
  deno: () => [process.env.DENO ?? 'deno', ['run', '-A', '--unstable-byonm', join(here, 'deno.mjs')]],
  workers: (port) => {
    let args = ['dev', '-c', join(here, 'wrangler.json'), '--port', port, '--ip', '127.0.0.1']
    return process.env.WRANGLER ? [process.env.WRANGLER, args] : ['npx', ['--yes', 'wrangler@4', ...args]]
  },
}

const freePort = () =>
  new Promise((done) => {
    let probe = createServer().listen(0, '127.0.0.1', () => {
      let { port } = probe.address()
      probe.close(() => done(String(port)))
    })
  })

async function check(name) {
  let port = await freePort()
  let [command, args] = commands[name](port)
  // Its own process group, so that what wrangler starts is stopped with it.
  let server = spawn(command, args, { env: { ...process.env, PORT: port }, detached: true })
  let log = ''
  server.stdout.on('data', (chunk) => (log += chunk))
  server.stderr.on('data', (chunk) => (log += chunk))
  server.on('error', (error) => (log += error.message))
  try {
    let base = `http://127.0.0.1:${port}`
    for (let attempt = 0; ; attempt++) {
      if (await fetch(`${base}/count`).then((response) => response.ok, () => false)) break
      if (attempt > 600 || server.exitCode !== null) throw new Error(`${name} did not start:\n${log}`)
      await new Promise((done) => setTimeout(done, 100))
    }
    console.log(`== ${name}`)
    let smoke = spawn(process.execPath, [join(here, 'smoke.mjs'), base], { stdio: 'inherit' })
    return await new Promise((done) => smoke.on('close', (code) => done(code === 0)))
  } finally {
    try {
      process.kill(-server.pid)
    } catch {
      // It never started or has already stopped.
    }
  }
}

let names = process.argv.slice(2)
let failed = []
for (let name of names.length ? names : Object.keys(commands)) {
  if (!(await check(name).catch((error) => void console.error(error.message)))) failed.push(name)
}
if (failed.length) console.error(`Failed: ${failed.join(', ')}`)
process.exit(failed.length ? 1 : 0)
