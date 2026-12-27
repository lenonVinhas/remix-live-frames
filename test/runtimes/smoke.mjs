// Usage: node test/runtimes/smoke.mjs http://127.0.0.1:8787
// Drives a running runtime app: delivery, resume, resync, an idle stream and many streams.
let base = process.argv[2]
let idleMs = Number(process.env.IDLE_MS ?? 25_000)
let sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let publish = async (topic, html) => {
  let response = await fetch(`${base}/publish?topic=${topic}&html=${html}`)
  if (!response.ok) throw new Error(`publish ${response.status}: ${await response.text()}`)
  return response.text()
}

async function connect(query, headers) {
  let controller = new AbortController()
  let response = await fetch(`${base}/_live/frames?${query}`, { signal: controller.signal, headers })
  let stream = { status: response.status, type: response.headers.get('content-type'), text: '', ended: false }
  stream.close = () => controller.abort()
  let reader = response.body.getReader()
  let decoder = new TextDecoder()
  void (async () => {
    while (true) {
      let { done, value } = await reader.read()
      if (done) break
      stream.text += decoder.decode(value, { stream: true })
    }
    stream.ended = true
  })().catch(() => (stream.ended = true))
  stream.has = async (needle, ms = 3000) => {
    for (let waited = 0; waited < ms; waited += 20) {
      if (stream.text.includes(needle)) return true
      await sleep(20)
    }
    return false
  }
  return stream
}

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
async function step(name, run) {
  try {
    await run()
  } catch (error) {
    check(name, false, String(error.message ?? error).slice(0, 200))
  }
}

await step('delivery', async () => {
  let stream = await connect('topic=a')
  check('stream opens as text/event-stream', stream.status === 200 && stream.type.startsWith('text/event-stream'))
  let id = await publish('a', 'one')
  check('a published patch arrives at once', await stream.has('"html":"one"'))
  stream.close()
  await sleep(200)
  await publish('a', 'while-away')
  let resumed = await connect('topic=a', { 'Last-Event-ID': id })
  check('resume replays what was missed', await resumed.has('while-away'))
  check('resume does not repeat what was seen', !resumed.text.includes('"html":"one"'))
  resumed.close()
  let stale = await connect('topic=a', { 'Last-Event-ID': 'old-1' })
  check('an unknown resume point asks for resync', await stale.has('live-frame:resync'))
  stale.close()
})

await step('idle stream', async () => {
  let stream = await connect('topic=idle')
  await sleep(idleMs)
  check(`stream survives ${idleMs / 1000}s idle`, !stream.ended)
  await publish('idle', 'after-idle')
  check('and still delivers', await stream.has('after-idle'))
  stream.close()
})

await step('many streams', async () => {
  let streams = await Promise.all(Array.from({ length: 100 }, () => connect('topic=many')))
  await publish('many', 'to-all')
  let got = await Promise.all(streams.map((stream) => stream.has('to-all', 5000)))
  check('100 streams all receive', got.every(Boolean), `${got.filter(Boolean).length}/100`)
  for (let stream of streams) stream.close()
  await sleep(500)
  await publish('many', 'after-close')
  check('publishing after they close works', true)
  let count = ''
  for (let waited = 0; waited < 30_000; waited += 500) {
    count = await (await fetch(`${base}/count`)).text()
    if (count === '0') break
    await publish('many', 'nudge')
    await sleep(500)
  }
  check('every closed stream is unsubscribed', count === '0', `${count} left`)
})

process.exit(failed ? 1 : 0)
