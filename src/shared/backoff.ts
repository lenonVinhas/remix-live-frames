import type { BackoffOptions } from './types.ts'

const DEFAULT_BASE_DELAY_MS = 1_000
const DEFAULT_MAX_DELAY_MS = 30_000
const DEFAULT_FACTOR = 2
const DEFAULT_JITTER_RATIO = 0.3

function finiteOrDefault(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Computes the delay in milliseconds before reconnection attempt `attempt`.
 *
 * The delay grows as `baseDelayMs * factor^attempt`, is capped at `maxDelayMs`, and is then randomized by `jitterRatio`. The result is always a finite integer `>= 0`.
 *
 * @param attempt - Zero-based retry attempt. Negative or non-finite values are treated as `0`.
 * @param options - Backoff tuning; see {@link BackoffOptions}.
 * @returns The delay in milliseconds.
 *
 * @example
 * ```ts
 * computeReconnectDelay(3, { baseDelayMs: 500, jitterRatio: 0 }) // 4000
 * ```
 */
export function computeReconnectDelay(attempt: number, options?: BackoffOptions): number {
  let baseDelayMs = Math.max(0, finiteOrDefault(options?.baseDelayMs, DEFAULT_BASE_DELAY_MS))
  if (baseDelayMs === 0) {
    return 0
  }

  let maxDelayMs = Math.max(baseDelayMs, finiteOrDefault(options?.maxDelayMs, DEFAULT_MAX_DELAY_MS))
  let factor = Math.max(1, finiteOrDefault(options?.factor, DEFAULT_FACTOR))
  let jitterRatio = Math.min(1, Math.max(0, finiteOrDefault(options?.jitterRatio, DEFAULT_JITTER_RATIO)))
  let random = options?.random ?? Math.random

  let safeAttempt = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0
  let rawExponential = baseDelayMs * Math.pow(factor, safeAttempt)
  let exponential = Number.isFinite(rawExponential)
    ? Math.min(maxDelayMs, rawExponential)
    : maxDelayMs

  if (jitterRatio === 0) {
    return Math.round(exponential)
  }

  let rawSample = random()
  let sample = Number.isFinite(rawSample) ? Math.min(1, Math.max(0, rawSample)) : 0.5
  let multiplier = 1 - jitterRatio + 2 * jitterRatio * sample
  let result = Math.round(exponential * multiplier)
  return Number.isFinite(result) ? Math.max(0, result) : Math.round(maxDelayMs)
}
