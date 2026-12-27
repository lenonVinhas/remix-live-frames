import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { extractTsSnippets, findBrokenLinks } from '../../scripts/check-docs.mjs'

const packageRoot = join(import.meta.dirname, '../..')

function normalizeForReadme(source: string): string {
  return source.replace("'../../src/server/index.ts'", "'remix-live-frames/server'").trim()
}

describe('docs/readme', () => {
  it('embeds the tested quickstart server snippet verbatim', () => {
    let readme = readFileSync(join(packageRoot, 'README.md'), 'utf8')
    let source = readFileSync(join(packageRoot, 'examples/quickstart/app.ts'), 'utf8')
    assert.ok(
      readme.includes(normalizeForReadme(source)),
      'README.md quickstart must match examples/quickstart/app.ts (import path rewritten to remix-live-frames/server)',
    )
  })

  it('links every documented entrypoint to an existing docs index with zero broken links', () => {
    let readmePath = join(packageRoot, 'README.md')
    let readme = readFileSync(readmePath, 'utf8')
    assert.ok(readme.includes('docs/README.md'))
    assert.deepEqual(findBrokenLinks([readmePath, join(packageRoot, 'docs/README.md')]), [])
  })

  it('extracts TS/TSX snippets from authored docs', () => {
    let snippets = extractTsSnippets([
      join(packageRoot, 'README.md'),
      join(packageRoot, 'docs/testing.md'),
    ])
    assert.equal(snippets.length, 3)
  })
})
