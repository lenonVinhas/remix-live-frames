import type { TestContext } from 'remix/test'

/**
 * `t.waitFor` for tests that drive a browser. Its default of one second is not enough on a CI runner, where
 * a few cores run every test file and its browser at once.
 */
export function eventually(t: TestContext, assertion: () => unknown): Promise<unknown> {
  return t.waitFor(assertion, { timeout: 10_000 })
}
