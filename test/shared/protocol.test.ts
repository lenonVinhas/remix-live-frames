import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { rewriteDtsSpecifiers } from '../../scripts/fix-dts-extensions.mjs'
import * as rootExports from '../../src/index.ts'
import * as sharedExports from '../../src/shared/index.ts'
import {
  LIVE_FRAME_EVENTS,
  isLiveFrameMode,
  parseEventId,
  parsePatchPayload,
  parseResyncPayload,
  serializePatchPayload,
  validateTarget,
  validateTopic,
} from '../../src/shared/index.ts'

describe('shared/protocol', () => {
  it('validates supported live frame modes', () => {
    assert.equal(isLiveFrameMode('replace'), true)
    assert.equal(isLiveFrameMode('append'), true)
    assert.equal(isLiveFrameMode('prepend'), true)
    assert.equal(isLiveFrameMode('remove'), false)
    assert.equal(isLiveFrameMode(null), false)
    assert.equal(isLiveFrameMode(123), false)
  })

  it('validates and rejects invalid topics and targets', () => {
    assert.equal(validateTopic('room:42'), 'room:42')
    assert.equal(validateTopic('orders.live-1'), 'orders.live-1')
    assert.equal(validateTarget('messages-frame'), 'messages-frame')

    assert.throws(() => validateTopic(''), /topic/i)
    assert.throws(() => validateTopic('   '), /topic/i)
    assert.throws(() => validateTopic('bad\ntopic'), /topic/i)
    assert.throws(() => validateTopic('bad\rtopic'), /topic/i)
    assert.throws(() => validateTopic('a'.repeat(129)), /topic/i)

    assert.throws(() => validateTarget(''), /target/i)
    assert.throws(() => validateTarget('bad\ntarget'), /target/i)
    assert.throws(() => validateTarget('a'.repeat(129)), /target/i)
  })

  it('round-trips patch payloads safely', () => {
    let serialized = serializePatchPayload({
      topic: 'room:1',
      target: 'chat',
      mode: 'append',
      html: '<li>Hello\nWorld</li>',
      timestamp: 1735171200000,
    })

    assert.equal(serialized.includes('\n'), false)

    let parsed = parsePatchPayload(serialized, '1-10')
    assert.deepEqual(parsed, {
      id: '1-10',
      topic: 'room:1',
      target: 'chat',
      mode: 'append',
      html: '<li>Hello\nWorld</li>',
      timestamp: 1735171200000,
    })
  })

  it('returns null for malformed patch payloads', () => {
    assert.equal(parsePatchPayload('not-json', '1-1'), null)
    assert.equal(
      parsePatchPayload(JSON.stringify({ topic: 'a', target: 'b', mode: 'invalid', html: '' }), '1-1'),
      null,
    )
    assert.equal(
      parsePatchPayload(JSON.stringify({ topic: '', target: 'b', mode: 'replace', html: '' }), '1-1'),
      null,
    )
  })

  it('parses resync payloads and exposes stable event names', () => {
    assert.equal(LIVE_FRAME_EVENTS.patch, 'live-frame:patch')
    assert.equal(LIVE_FRAME_EVENTS.resync, 'live-frame:resync')

    let parsed = parseResyncPayload(JSON.stringify({ topic: 'room:1', reason: 'history_expired' }))
    assert.deepEqual(parsed, { topic: 'room:1', reason: 'history_expired' })
    assert.equal(parseResyncPayload(JSON.stringify({ topic: 'room:1', reason: 'unknown' })), null)
  })

  it('parses epoch-seq event IDs cleanly and rejects malformed inputs', () => {
    assert.deepEqual(parseEventId('e1-42'), { epoch: 'e1', seq: 42 })
    assert.deepEqual(parseEventId('  ep-a-7  '), { epoch: 'ep-a', seq: 7 })
    assert.equal(parseEventId('-1'), null)
    assert.equal(parseEventId('   '), null)
    assert.equal(parseEventId('e1-abc'), null)
    assert.equal(parseEventId('e1-'), null)
  })

  it('restricts root package entrypoint exports to isomorphic shared module only', () => {
    assert.deepEqual(Object.keys(rootExports).sort(), Object.keys(sharedExports).sort())
    assert.equal('createLiveFrameBroker' in rootExports, false)
    assert.equal('createLiveFrameClient' in rootExports, false)
    assert.equal('liveFrame' in rootExports, false)
  })

  it('rewrites relative .ts/.tsx/.mts/.cts specifiers (including inline import() types) to .js/.mjs/.cjs in emitted .d.ts content', () => {
    let sample = [
      "export * from './shared/index.ts';",
      "import type { LiveFrameBroker } from './broker.mts';",
      "import type { CjsHelper } from './helper.cts';",
      "import type { LiveComp } from './comp.tsx';",
      "type Foo = import('../shared/types.ts').LiveFramePatch;",
      "type Bar = import('./with-opts.ts', { with: { 'resolution-mode': 'import' } }).Baz;",
    ].join('\n')

    let rewritten = rewriteDtsSpecifiers(sample)
    assert.equal(/\.(?:[cm]?ts|tsx)['"]/.test(rewritten), false)
    assert.ok(rewritten.includes("'./shared/index.js'"))
    assert.ok(rewritten.includes("'./broker.mjs'"))
    assert.ok(rewritten.includes("'./helper.cjs'"))
    assert.ok(rewritten.includes("'./comp.js'"))
    assert.ok(rewritten.includes("import('../shared/types.js')"))
    assert.ok(rewritten.includes("import('./with-opts.js',"))

    let distDir = join(import.meta.dirname, '../../dist')
    if (existsSync(distDir)) {
      let stack = [distDir]
      while (stack.length > 0) {
        let dir = stack.pop()!
        for (let entry of readdirSync(dir, { withFileTypes: true })) {
          let fullPath = join(dir, entry.name)
          if (entry.isDirectory()) {
            stack.push(fullPath)
          } else if (entry.name.endsWith('.d.ts')) {
            let content = readFileSync(fullPath, 'utf8')
            assert.equal(/\.(?:[cm]?ts|tsx)['"]/.test(content), false, `Found unrewritten TS specifier in ${fullPath}`)
          }
        }
      }
    }
  })
})
