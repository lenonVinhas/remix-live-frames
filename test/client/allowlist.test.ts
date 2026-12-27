import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { createAllowlistSanitizer } from '../../src/client/index.ts'

describe('createAllowlistSanitizer() without a DOM', () => {
  it('escapes everything, as there is no parser to rely on', () => {
    assert.equal(createAllowlistSanitizer()('<p>a</p>'), '&lt;p&gt;a&lt;/p&gt;')
  })
})
