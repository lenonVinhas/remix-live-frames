// Follows the README tutorial: a new Remix application, the packed library, the files copied from the README
// itself, then two browser windows. `KEEP=1` leaves the application on disk.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { chromium } = createRequire(join(packageRoot, 'package.json'))('playwright')
const work = mkdtempSync(join(tmpdir(), 'rlf-install-'))
const app = join(work, 'live-demo')
const run = (cwd, command, ...args) => execFileSync(command, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] })

/** The blocks the README marks with `app-file` (whole files) and `app-edit` (diffs). */
function tutorial() {
  let readme = readFileSync(join(packageRoot, 'README.md'), 'utf8')
  let pattern = /<!-- app-(file|edit): (\S+) -->\s*(?:<!-- docs-check:ignore -->\s*)?```\w+\n([\s\S]*?)```/g
  return Array.from(readme.matchAll(pattern), ([, kind, path, code]) => ({ kind, path, code }))
}

function apply({ kind, path, code }) {
  let file = join(app, path)
  if (kind === 'file') return writeFileSync(file, code)
  let lines = code.trimEnd().split('\n')
  let side = (skip) => lines.filter((line) => line[0] !== skip).map((line) => line.slice(1)).join('\n')
  let source = readFileSync(file, 'utf8')
  let before = side('+')
  if (!source.includes(before)) throw new Error(`The README edits a line that ${path} no longer has:\n${before}`)
  writeFileSync(file, source.replace(before, () => side('-')))
}

const freePort = () =>
  new Promise((done) => {
    let probe = createServer().listen(0, () => {
      let { port } = probe.address()
      probe.close(() => done(port))
    })
  })

async function until(what, check, timeoutMs = 20_000) {
  let deadline = Date.now() + timeoutMs
  while (!(await check().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((done) => setTimeout(done, 100))
  }
}

let server
let browser
try {
  run(packageRoot, 'npm', 'run', 'build')
  let [{ filename }] = JSON.parse(run(packageRoot, 'npm', 'pack', '--json', '--ignore-scripts', '--pack-destination', work))
  run(work, 'npx', '--yes', 'remix@3', 'new', 'live-demo')
  run(app, 'npm', 'install', '--no-audit', '--no-fund')
  run(app, 'npm', 'install', '--no-audit', '--no-fund', join(work, filename))

  let steps = tutorial()
  if (steps.length < 5) throw new Error(`Only ${steps.length} tutorial files found in the README`)
  steps.forEach(apply)
  try {
    run(app, 'npm', 'run', 'typecheck')
  } catch (error) {
    throw new Error(`The tutorial does not typecheck:\n${error.stdout}`)
  }

  let port = await freePort()
  let log = ''
  server = spawn('node', ['--import', 'remix/node-tsx', 'server.ts'], {
    cwd: app,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'development' },
  })
  server.stdout.on('data', (chunk) => (log += chunk))
  server.stderr.on('data', (chunk) => (log += chunk))
  await until(`the server:\n${log}`, async () => log.includes('listening'))

  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  let errors = []
  let open = async () => {
    let page = await (await browser.newContext()).newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    await page.goto(`http://localhost:${port}/`)
    await until('the connection to open', async () => (await page.locator('#status').getAttribute('data-live-status')) === 'open')
    return page
  }
  let items = (page) => page.locator('#messages li').allInnerTexts()

  let first = await open()
  let second = await open()
  let text = '<img src=x onerror=alert(1)> "quoted"'
  await first.getByLabel('Message').fill(text)
  await first.getByRole('button', { name: 'Send' }).click()
  for (let page of [first, second]) {
    await until('the message', async () => (await items(page)).includes(text))
  }
  await new Promise((done) => setTimeout(done, 500))
  for (let page of [first, second]) {
    let shown = await items(page)
    if (shown.join('|') !== `Welcome!|${text}`) throw new Error(`Unexpected list: ${shown.join('|')}`)
  }
  if (errors.length) throw new Error(`Errors in the browser:\n${errors.join('\n')}`)
  console.log(`install:check OK (${steps.length} files from the README, ${filename})`)
} finally {
  await browser?.close()
  server?.kill()
  if (!process.env.KEEP) rmSync(work, { recursive: true, force: true })
  else console.log(app)
}
