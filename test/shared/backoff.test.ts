import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { computeReconnectDelay } from '../../src/shared/index.ts'

describe('shared/backoff', () => {
  it('computes exponential backoff without jitter when jitterRatio is 0', () => {
    let opts = { baseDelayMs: 500, maxDelayMs: 5_000, factor: 2, jitterRatio: 0 }

    assert.equal(computeReconnectDelay(0, opts), 500)
    assert.equal(computeReconnectDelay(1, opts), 1_000)
    assert.equal(computeReconnectDelay(2, opts), 2_000)
    assert.equal(computeReconnectDelay(3, opts), 4_000)
    assert.equal(computeReconnectDelay(4, opts), 5_000)
    assert.equal(computeReconnectDelay(10, opts), 5_000)
  })

  it('applies bounded deterministic jitter using injected random()', () => {
    let minDelay = computeReconnectDelay(1, {
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      factor: 2,
      jitterRatio: 0.25,
      random: () => 0,
    })
    let midDelay = computeReconnectDelay(1, {
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      factor: 2,
      jitterRatio: 0.25,
      random: () => 0.5,
    })
    let maxDelay = computeReconnectDelay(1, {
      baseDelayMs: 1_000,
      maxDelayMs: 30_000,
      factor: 2,
      jitterRatio: 0.25,
      random: () => 1,
    })

    assert.equal(minDelay, 1_500)
    assert.equal(midDelay, 2_000)
    assert.equal(maxDelay, 2_500)
  })

  it('clamps negative attempts to 0', () => {
    assert.equal(computeReconnectDelay(-3, { baseDelayMs: 250, jitterRatio: 0 }), 250)
  })

  it('never returns NaN when baseDelayMs is 0 with large attempt or NaN options', () => {
    assert.equal(computeReconnectDelay(2000, { baseDelayMs: 0, factor: 2, jitterRatio: 0.3 }), 0)
    assert.equal(
      Number.isFinite(
        computeReconnectDelay(Number.NaN, {
          baseDelayMs: Number.NaN,
          maxDelayMs: Number.NaN,
          factor: Number.NaN,
          jitterRatio: Number.NaN,
          random: () => Number.NaN,
        }),
      ),
      true,
    )
    // Large finite maxDelayMs overflowing under jitter must return maxDelayMs, not 0
    assert.equal(
      computeReconnectDelay(0, {
        baseDelayMs: Number.MAX_VALUE,
        maxDelayMs: Number.MAX_VALUE,
        jitterRatio: 0.5,
        random: () => 1,
      }),
      Number.MAX_VALUE,
    )
  })
})
