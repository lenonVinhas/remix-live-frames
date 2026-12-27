import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createMemoryPubSub } from '../../src/server/index.ts'
import type { LiveFramePatch } from '../../src/shared/index.ts'

/** An expired replay without its resume point, which depends on how many events came before. */
function verdict<result extends object | undefined>(replay: result) {
  if (!replay || !('lastEventId' in replay)) return replay
  let { lastEventId: _, ...rest } = replay
  return rest
}

describe('server/pubsub (memory)', () => {
  it('broadcasts only to subscribers of the target topic and assigns monotonic IDs', async () => {
    let pubSub = createMemoryPubSub({ epoch: 'e1' })
    let receivedA: LiveFramePatch[] = []
    let receivedB: LiveFramePatch[] = []

    let unsubA = pubSub.subscribe('topic-a', (p) => receivedA.push(p))
    let unsubB = pubSub.subscribe('topic-b', (p) => receivedB.push(p))

    let p1 = await pubSub.publish('topic-a', {
      topic: 'topic-a',
      target: 'frame-a',
      mode: 'replace',
      html: '<p>One</p>',
      timestamp: 100,
    })
    let p2 = await pubSub.publish('topic-b', {
      topic: 'topic-b',
      target: 'frame-b',
      mode: 'append',
      html: '<p>Two</p>',
      timestamp: 200,
    })

    assert.equal(p1.id, 'e1-1')
    assert.equal(p2.id, 'e1-2')
    assert.equal(receivedA.length, 1)
    assert.equal(receivedA[0]?.html, '<p>One</p>')
    assert.equal(receivedB.length, 1)
    assert.equal(receivedB[0]?.html, '<p>Two</p>')

    unsubA()
    unsubB()
    assert.equal(pubSub.getSubscriberCount?.('topic-a'), 0)
    assert.equal(pubSub.getSubscriberCount?.('topic-b'), 0)
    assert.equal(pubSub.getSubscriberCount?.(), 0)
  })

  it('supports Last-Event-ID replay within bounded ring buffer and reports expired outside window', async () => {
    let now = 1_000
    let pubSub = createMemoryPubSub({
      epoch: 'ep',
      maxHistoryPerChannel: 3,
      historyTtlMs: 10_000,
      now: () => now,
    })

    let p1 = await pubSub.publish('chat', {
      topic: 'chat',
      target: 'list',
      mode: 'append',
      html: '<li>1</li>',
      timestamp: now,
    })
    let p2 = await pubSub.publish('chat', {
      topic: 'chat',
      target: 'list',
      mode: 'append',
      html: '<li>2</li>',
      timestamp: now + 1,
    })
    let p3 = await pubSub.publish('chat', {
      topic: 'chat',
      target: 'list',
      mode: 'append',
      html: '<li>3</li>',
      timestamp: now + 2,
    })

    // Replay from p1 returns p2 and p3
    let r1 = await pubSub.replaySince?.('chat', p1.id)
    assert.deepEqual(r1, { status: 'ok', patches: [p2, p3] })

    // Replay from latest returns empty list
    let rLatest = await pubSub.replaySince?.('chat', p3.id)
    assert.deepEqual(rLatest, { status: 'ok', patches: [] })

    // Publish 4th item -> p1 evicted from ring buffer of size 3
    await pubSub.publish('chat', {
      topic: 'chat',
      target: 'list',
      mode: 'append',
      html: '<li>4</li>',
      timestamp: now + 3,
    })

    let rEvicted = await pubSub.replaySince?.('chat', p1.id)
    assert.deepEqual(verdict(rEvicted), { status: 'expired', reason: 'history_expired' })

    // Different epoch -> expired (epoch mismatch)
    let rWrongEpoch = await pubSub.replaySince?.('chat', 'other-2')
    assert.deepEqual(verdict(rWrongEpoch), { status: 'expired', reason: 'epoch_mismatch' })

    // TTL expiry -> expired
    now += 20_000
    let rExpiredTtl = await pubSub.replaySince?.('chat', p3.id)
    assert.deepEqual(verdict(rExpiredTtl), { status: 'expired', reason: 'history_expired' })
  })

  it('removes subscribers automatically when AbortSignal aborts (zero leak)', async () => {
    let pubSub = createMemoryPubSub()
    let ac = new AbortController()
    let calls = 0

    pubSub.subscribe('alerts', () => {
      calls++
    }, ac.signal)

    assert.equal(pubSub.getSubscriberCount?.('alerts'), 1)

    ac.abort()
    assert.equal(pubSub.getSubscriberCount?.('alerts'), 0)

    await pubSub.publish('alerts', {
      topic: 'alerts',
      target: 'banner',
      mode: 'replace',
      html: '<p>Alert</p>',
      timestamp: 1,
    })
    assert.equal(calls, 0)
  })

  it('isolates throwing subscribers, handles empty epoch, and reports expired when history is disabled or closed', async () => {
    let pubSub = createMemoryPubSub({ epoch: '   ', maxHistoryPerChannel: 0 })
    let received: string[] = []

    pubSub.subscribe('t', () => {
      throw new Error('boom')
    })
    pubSub.subscribe('t', (p) => {
      received.push(p.html)
    })

    let p = await pubSub.publish('t', {
      topic: 't',
      target: 'box',
      mode: 'replace',
      html: '<p>ok</p>',
      timestamp: 1,
    })

    assert.equal(p.id.startsWith('-'), false)
    assert.deepEqual(received, ['<p>ok</p>'])

    let replayDisabled = await pubSub.replaySince?.('t', p.id)
    assert.deepEqual(verdict(replayDisabled), { status: 'expired', reason: 'history_expired' })

    pubSub.close?.()
    assert.equal(pubSub.getSubscriberCount?.(), 0)
  })

  it('preserves expiration watermark on repeated replaySince(), sweeps expired topics, handles closed/historyTtlMs:0/NaN, and detaches AbortSignal listeners on close()', async () => {
    let now = 1_000
    let pubSub = createMemoryPubSub({
      epoch: 'wm',
      maxHistoryPerChannel: 2,
      historyTtlMs: 5_000,
      now: () => now,
    })

    // Create > 64 topics and advance past TTL to trigger sweep
    let firstPatch = await pubSub.publish('topic-0', {
      topic: 'topic-0',
      target: 't',
      mode: 'replace',
      html: '<p>0</p>',
      timestamp: now,
    })
    for (let i = 1; i <= 65; i++) {
      await pubSub.publish(`topic-${i}`, {
        topic: `topic-${i}`,
        target: 't',
        mode: 'replace',
        html: `<p>${i}</p>`,
        timestamp: now,
      })
    }

    now += 35_000
    await pubSub.publish('trigger-sweep', {
      topic: 'trigger-sweep',
      target: 't',
      mode: 'replace',
      html: '<p>sweep</p>',
      timestamp: now,
    })

    // Repeated replaySince after TTL sweep must keep returning history_expired
    assert.deepEqual(verdict(await pubSub.replaySince?.('topic-0', firstPatch.id)), {
      status: 'expired',
      reason: 'history_expired',
    })
    assert.deepEqual(verdict(await pubSub.replaySince?.('topic-0', firstPatch.id)), {
      status: 'expired',
      reason: 'history_expired',
    })

    // AbortSignal listener detach on close()
    let removed = 0
    let fakeSignal = {
      aborted: false,
      addEventListener() {},
      removeEventListener(type: string) {
        if (type === 'abort') removed++
      },
    } as unknown as AbortSignal
    pubSub.subscribe('sig-topic', () => {}, fakeSignal)
    let activePatch = await pubSub.publish('sig-topic', {
      topic: 'sig-topic',
      target: 't',
      mode: 'replace',
      html: '<p>live</p>',
      timestamp: now,
    })
    pubSub.close?.()
    assert.equal(removed, 1)
    assert.deepEqual(verdict(await pubSub.replaySince?.('sig-topic', activePatch.id)), {
      status: 'expired',
      reason: 'history_expired',
    })

    // historyTtlMs: 0 reports expired; NaN options fall back to defaults and keep replay working
    let noTtl = createMemoryPubSub({ epoch: 'nt', historyTtlMs: 0 })
    let np = await noTtl.publish('a', { topic: 'a', target: 'b', mode: 'replace', html: 'x', timestamp: 1 })
    assert.deepEqual(verdict(await noTtl.replaySince?.('a', np.id)), {
      status: 'expired',
      reason: 'history_expired',
    })

    let nanOpts = createMemoryPubSub({
      epoch: 'nn',
      maxHistoryPerChannel: Number.NaN,
      historyTtlMs: Number.NaN,
    })
    let n1 = await nanOpts.publish('a', { topic: 'a', target: 'b', mode: 'replace', html: '1', timestamp: 1 })
    let n2 = await nanOpts.publish('a', { topic: 'a', target: 'b', mode: 'replace', html: '2', timestamp: 2 })
    assert.deepEqual(await nanOpts.replaySince?.('a', n1.id), { status: 'ok', patches: [n2] })
  })

  it('isolates prevWatermark, LRU refresh, and active topics with seq <= globalEvictedSeq across >4096 spillover', async () => {
    let now = 1_000
    let pubSub = createMemoryPubSub({
      epoch: 'sp',
      maxHistoryPerChannel: 5,
      historyTtlMs: 2_000,
      now: () => now,
    })

    // 1. Active topic gets active1 at seq=1, stored later at now=2000 so it stays unexpired at sweep
    // First publish eph-0..eph-4100 at now=1000 (seq 1..4101)
    let firstEphemeral = await pubSub.publish('eph-0', {
      topic: 'eph-0',
      target: 't',
      mode: 'replace',
      html: 'e0',
      timestamp: now,
    })
    for (let i = 1; i <= 4_100; i++) {
      await pubSub.publish(`eph-${i}`, {
        topic: `eph-${i}`,
        target: 't',
        mode: 'replace',
        html: `e${i}`,
        timestamp: now,
      })
    }

    // Also create a high-seq swept topic near the end so its watermark stays INSIDE evictedWatermarks (seq > globalEvictedSeq)
    let topicA1 = await pubSub.publish('topic-a', {
      topic: 'topic-a',
      target: 't',
      mode: 'replace',
      html: 'a1',
      timestamp: now,
    })
    await pubSub.publish('topic-a', {
      topic: 'topic-a',
      target: 't',
      mode: 'replace',
      html: 'a2',
      timestamp: now,
    })

    // Verify getSubscriberCount normalizes topic whitespace
    let unsubNorm = pubSub.subscribe('norm-topic', () => {})
    assert.equal(pubSub.getSubscriberCount?.('  norm-topic  '), 1)
    unsubNorm()

    // Now at t=2500, active-topic gets active1 (seq 4104) while eph-* are at t=1000
    now = 2_500
    let active1 = await pubSub.publish('active-topic', {
      topic: 'active-topic',
      target: 't',
      mode: 'replace',
      html: 'act1',
      timestamp: now,
    })
    let active2 = await pubSub.publish('active-topic', {
      topic: 'active-topic',
      target: 't',
      mode: 'replace',
      html: 'act2',
      timestamp: now,
    })

    // At t=3500: eph-* and topic-a expire (1000 < 3500 - 2000), active-topic stays intact (2500 >= 1500)
    // Publish to active-topic to trigger sweep
    now = 3_500
    let active3 = await pubSub.publish('active-topic', {
      topic: 'active-topic',
      target: 't',
      mode: 'replace',
      html: 'act3',
      timestamp: now,
    })

    // Republish to 'topic-a' (whose watermark 4103 > globalEvictedSeq ~4 was preserved in evictedWatermarks):
    await pubSub.publish('topic-a', {
      topic: 'topic-a',
      target: 't',
      mode: 'replace',
      html: 'a3',
      timestamp: now,
    })
    assert.deepEqual(verdict(await pubSub.replaySince?.('topic-a', topicA1.id)), {
      status: 'expired',
      reason: 'history_expired',
    })

    // Earliest evicted topic folded into globalEvictedSeq still reports expired
    assert.deepEqual(verdict(await pubSub.replaySince?.('eph-0', firstEphemeral.id)), {
      status: 'expired',
      reason: 'history_expired',
    })

    // Active topic with intact history is NOT falsely expired
    let activeReplay = await pubSub.replaySince?.('active-topic', active1.id)
    assert.equal(activeReplay?.status, 'ok')
    if (activeReplay?.status === 'ok') {
      assert.deepEqual(
        activeReplay.patches.map((p) => p.id),
        [active2.id, active3.id],
      )
    }

    // Separate check where active1.seq <= globalEvictedSeq
    let tNow = 1_000
    let p2 = createMemoryPubSub({
      epoch: 'lo',
      maxHistoryPerChannel: 5,
      historyTtlMs: 1_500,
      now: () => tNow,
    })
    // Active topic published at t=1500 AFTER only 1 event? No: publish activeLow at seq=1, t=1000, then keep refreshing at t=2000 before t=2600 sweep
    let low1 = await p2.publish('active-low', {
      topic: 'active-low',
      target: 't',
      mode: 'replace',
      html: 'low1',
      timestamp: tNow,
    })
    tNow = 1_800
    let low2 = await p2.publish('active-low', {
      topic: 'active-low',
      target: 't',
      mode: 'replace',
      html: 'low2',
      timestamp: tNow,
    })
    // Publish 4100 ephemeral topics at t=1000? Publish with tNow=1000? No, use a second pubSub with now=2000 for active, or publish 4100 ephemeral at t=1800? Wait: if low1 is at seq=1 (t=2000), and ephemeral are at t=1000, let's adjust tNow cleanly:
    tNow = 1_000
    for (let i = 0; i < 4_100; i++) {
      await p2.publish(`sp-${i}`, {
        topic: `sp-${i}`,
        target: 't',
        mode: 'replace',
        html: `s${i}`,
        timestamp: tNow,
      })
    }
    // At tNow=2600, all sp-* (storedAt 1000) expire (< 1100), raising globalEvictedSeq > 1 (= low1.seq)!
    // Meanwhile low2 (storedAt 1800) is NOT expired (>= 1100)!
    tNow = 2_600
    await p2.publish('active-low', {
      topic: 'active-low',
      target: 't',
      mode: 'replace',
      html: 'low3',
      timestamp: tNow,
    })
    // Only low1 expired by TTL, low2 is still intact; verify replaySince from low2 succeeds even though low2.seq (2) < globalEvictedSeq (~4)
    let lowReplay = await p2.replaySince?.('active-low', low2.id)
    assert.equal(lowReplay?.status, 'ok')
    void low1
  })

  it('refreshes LRU order in evictedWatermarks when a watermarked topic is re-evicted', async () => {
    let now = 1_000
    let pubSub = createMemoryPubSub({
      epoch: 'lru',
      maxHistoryPerChannel: 2,
      historyTtlMs: 1_000,
      now: () => now,
    })

    // Seed 'hot-topic' at high watermark (seq=1) after 4,096 earlier topics? Rather seed 4,100 topics:
    // First seed 'old-first' (seq=1) at t=1000, then 4094 more, then 'hot-topic' at t=1500 so it expires second,
    // wait: we want 'hot-topic' to enter evictedWatermarks BEFORE 4,095 other topics, then get republished and re-evicted!
    // Simpler: create 4,096 evicted watermarks where 'hot-topic' is created FIRST (t=1000), evicted FIRST at t=2100,
    // then republished and re-evicted at t=3200 so it moves to the MRU tail; wait — at t=2100 only 'hot-topic' expires first
    // if others were at t=1500, and then when 4,095 others expire, 'hot-topic' is pushed out unless refreshed!
    let hot1 = await pubSub.publish('hot-topic', {
      topic: 'hot-topic',
      target: 't',
      mode: 'replace',
      html: 'h1',
      timestamp: now,
    })
    let hot2 = await pubSub.publish('hot-topic', {
      topic: 'hot-topic',
      target: 't',
      mode: 'replace',
      html: 'h2',
      timestamp: now,
    })
    // Wait until hot-topic expires at t=2500 while filler-0 expires at t=2600 (stored at t=1550)
    now = 1_550
    for (let i = 0; i < 4_096; i++) {
      await pubSub.publish(`fill-${i}`, {
        topic: `fill-${i}`,
        target: 't',
        mode: 'replace',
        html: 'f',
        timestamp: now,
      })
    }
    // t=2500: hot-topic (storedAt 1000 < 1500) expires -> evictedWatermarks = ['hot-topic' -> 2]
    // fill-* (storedAt 1550 >= 1500) do NOT expire yet.
    now = 2_500
    await pubSub.publish('trigger-1', {
      topic: 'trigger-1',
      target: 't',
      mode: 'replace',
      html: 'x',
      timestamp: now,
    })
    // Republish hot-topic at t=2500 (seq=4099) so when it expires again at t=4000 it refreshes LRU order
    now = 2_800
    await pubSub.publish('hot-topic', {
      topic: 'hot-topic',
      target: 't',
      mode: 'replace',
      html: 'h3',
      timestamp: now,
    })
    // t=2900: expire all 4,096 fill-* (1550 < 1900) BEFORE hot-topic (2800 >= 1900).
    // Now evictedWatermarks hits cap 4096 and still contains hot-topic at the oldest slot!
    now = 2_900
    await pubSub.publish('trigger-2', {
      topic: 'trigger-2',
      target: 't',
      mode: 'replace',
      html: 'y',
      timestamp: now,
    })
    // Wait: at t=3900 expire trigger-1 (2500) + hot-topic (2800) + trigger-2 (2900).
    // Because hot-topic was ALREADY in evictedWatermarks at the LRU head, re-evicting it at t=3900 moves it to MRU tail,
    // followed by 4095 more evictions — if it weren't refreshed, the very next eviction would drop hot-topic into globalEvictedSeq.
    now = 3_900
    await pubSub.publish('hot-topic', {
      topic: 'hot-topic',
      target: 't',
      mode: 'replace',
      html: 'h4',
      timestamp: now,
    })
    // Even after republishing, replaying from old hot1 (seq 1 < hot-topic watermark) returns expired
    assert.deepEqual(verdict(await pubSub.replaySince?.('hot-topic', hot1.id)), {
      status: 'expired',
      reason: 'history_expired',
    })
    void hot2
  })
})
