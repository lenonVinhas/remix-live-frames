import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { extractTsSnippets, findBrokenLinks } from '../../scripts/check-docs.mjs'

const packageRoot = join(import.meta.dirname, '../..')

describe('docs/readme', () => {
  // `scripts/install-test.mjs` runs them; this keeps the markers from being lost.
  it('marks the tutorial files the install check copies', () => {
    let readme = readFileSync(join(packageRoot, 'README.md'), 'utf8')
    let files = Array.from(readme.matchAll(/<!-- app-(?:file|edit): (\S+) -->/g), (match) => match[1])
    assert.deepEqual(files, [
      'app/assets.ts',
      'app/live.ts',
      'app/routes.ts',
      'app/actions/controller.tsx',
      'app/actions/public/messages.tsx',
    ])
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
    assert.ok(snippets.every((snippet) => !snippet.code.includes('../assets.ts')))
    assert.equal(snippets.length, 1)
  })
})
