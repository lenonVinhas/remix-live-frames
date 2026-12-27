import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createSseStream, formatSseComment, formatSseEvent } from '../../src/server/index.ts'

async function readChunks(stream: ReadableStream<Uint8Array>, count: number): Promise<string[]> {
  let reader = stream.getReader()
  let decoder = new TextDecoder()
  let chunks: string[] = []
  try {
    for (let i = 0; i < count; i++) {
      let result = await reader.read()
      if (result.done) break
      chunks.push(decoder.decode(result.value))
    }
  } finally {
    reader.releaseLock()
  }
  return chunks
}

describe('server/sse', () => {
  it('formats SSE events with id, event, retry, and multi-line data safely', () => {
    let formatted = formatSseEvent({
      id: '1-5',
      event: 'live-frame:patch',
      retry: 3_000,
      data: 'line1\nline2\r\nline3\rline4',
    })

    assert.equal(
      formatted,
      [
        'id: 1-5',
        'event: live-frame:patch',
        'retry: 3000',
        'data: line1',
        'data: line2',
        'data: line3',
        'data: line4',
        '',
        '',
      ].join('\n'),
    )
  })

  it('sanitizes control line breaks from id and event fields to prevent frame injection', () => {
    let formatted = formatSseEvent({
      id: '1\nevent:evil',
      event: 'patch\r\ndata:injected',
      data: 'ok',
    })

    assert.equal(formatted, 'id: 1event:evil\nevent: patchdata:injected\ndata: ok\n\n')
  })

  it('formats SSE comments for heartbeats', () => {
    assert.equal(formatSseComment('heartbeat 123'), ': heartbeat 123\n\n')
    assert.equal(formatSseComment('a\nb'), ': a\n: b\n\n')
  })

  it('emits initial retry, periodic heartbeats, and cleans up deterministically on AbortSignal', async (t) => {
    let timers = t.useFakeTimers({ now: 1_000 })
    let ac = new AbortController()
    let closedCount = 0

    let stream = createSseStream({
      retryMs: 2_500,
      heartbeatIntervalMs: 5_000,
      signal: ac.signal,
      onStart() {
        return () => {
          closedCount++
        }
      },
    })

    let reader = stream.getReader()
    let decoder = new TextDecoder()

    let first = await reader.read()
    assert.equal(first.done, false)
    assert.equal(decoder.decode(first.value), 'retry: 2500\n\n')

    timers.advance(5_000)
    let hb1 = await reader.read()
    assert.equal(hb1.done, false)
    assert.equal(decoder.decode(hb1.value), ': heartbeat 6000\n\n')

    ac.abort()
    let end = await reader.read()
    assert.equal(end.done, true)
    assert.equal(closedCount, 1)

    // Advancing timers after abort must not trigger additional callbacks or errors
    timers.advance(20_000)
    assert.equal(closedCount, 1)
  })

  it('cleans up when consumer cancels the ReadableStream', async (t) => {
    let timers = t.useFakeTimers()
    let cleanedUp = false

    let stream = createSseStream({
      retryMs: null,
      heartbeatIntervalMs: 1_000,
      onStart(emit) {
        emit.event({ event: 'test', data: 'hello' })
        return () => {
          cleanedUp = true
        }
      },
    })

    let chunks = await readChunks(stream, 1)
    assert.equal(chunks[0], 'event: test\ndata: hello\n\n')

    await stream.cancel('client gone')
    assert.equal(cleanedUp, true)
    timers.advance(10_000)
  })

  it('closes immediately without calling onStart when AbortSignal is already aborted', async () => {
    let ac = new AbortController()
    ac.abort()
    let started = false

    let stream = createSseStream({
      signal: ac.signal,
      onStart() {
        started = true
      },
    })

    let reader = stream.getReader()
    let result = await reader.read()
    assert.equal(result.done, true)
    assert.equal(started, false)
  })

  it('invokes async onStart cleanup safely when stream cancels before onStart resolves', async () => {
    let deferred = Promise.withResolvers<() => void>()
    let cleanupCalls = 0

    let stream = createSseStream({
      retryMs: null,
      heartbeatIntervalMs: 0,
      onStart: () => deferred.promise,
    })

    await stream.cancel('gone early')
    deferred.resolve(() => {
      cleanupCalls++
      throw new Error('cleanup error must be swallowed')
    })

    await Promise.resolve()
    await Promise.resolve()
    assert.equal(cleanupCalls, 1)
  })
})
