// Verifies relative Markdown links in README.md and docs/**/*.md and typechecks TS/TSX snippets.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LINK_PATTERN = /\]\(([^)\s]+)\)/g
const SNIPPET_PATTERN = /(<!--\s*docs-check:ignore\s*-->\s*)?```(tsx?)\r?\n([\s\S]*?)```/g

function collectMarkdown(dir, excludeDirs = []) {
  let files = []
  for (let name of readdirSync(dir)) {
    let full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (!excludeDirs.includes(full)) {
        files.push(...collectMarkdown(full, excludeDirs))
      }
    } else if (name.endsWith('.md')) {
      files.push(full)
    }
  }
  return files
}

export function findBrokenLinks(files) {
  let broken = []
  for (let file of files) {
    let source = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '')
    for (let match of source.matchAll(LINK_PATTERN)) {
      let target = match[1]
      if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target)) continue
      let targetPath = decodeURIComponent(target.split('#')[0] ?? '')
      if (!targetPath) continue
      if (!existsSync(resolve(dirname(file), targetPath))) {
        broken.push(`${relative(packageRoot, file)}: ${target}`)
      }
    }
  }
  return broken
}

export function extractTsSnippets(files) {
  let snippets = []
  for (let file of files) {
    let content = readFileSync(file, 'utf8')
    let index = 0
    for (let match of content.matchAll(SNIPPET_PATTERN)) {
      if (match[1]) continue
      let lang = match[2]
      let code = match[3]
      index++
      snippets.push({
        file: relative(packageRoot, file),
        lang,
        index,
        code,
      })
    }
  }
  return snippets
}

function resolveTscBin() {
  let local = join(packageRoot, 'node_modules/.bin/tsc')
  if (existsSync(local)) return local
  let monorepo = resolve(packageRoot, '../../node_modules/.bin/tsc')
  if (existsSync(monorepo)) return monorepo
  return 'tsc'
}

export function typecheckSnippets(files) {
  let snippets = extractTsSnippets(files)
  if (snippets.length === 0) return 0

  let tempDir = join(packageRoot, '.tmp-docs-check')
  rmSync(tempDir, { recursive: true, force: true })
  mkdirSync(tempDir, { recursive: true })

  try {
    let tsconfig = {
      extends: '../tsconfig.json',
      compilerOptions: {
        noEmit: true,
        baseUrl: '..',
        paths: {
          'remix-live-frames': ['./src/index.ts'],
          'remix-live-frames/shared': ['./src/shared/index.ts'],
          'remix-live-frames/server': ['./src/server/index.ts'],
          'remix-live-frames/client': ['./src/client/index.ts'],
          'remix-live-frames/testing': ['./src/testing/index.ts'],
        },
      },
      include: ['./**/*.ts', './**/*.tsx'],
    }
    writeFileSync(join(tempDir, 'tsconfig.json'), `${JSON.stringify(tsconfig, null, 2)}\n`)

    for (let snippet of snippets) {
      let safeName = snippet.file.replace(/[^a-z0-9]/gi, '_')
      let ext = snippet.lang === 'tsx' ? 'tsx' : 'ts'
      let outPath = join(tempDir, `${safeName}_${snippet.index}.${ext}`)
      writeFileSync(outPath, `${snippet.code.trimEnd()}\n`)
    }

    execFileSync(resolveTscBin(), ['--noEmit', '-p', join(tempDir, 'tsconfig.json')], {
      cwd: packageRoot,
      stdio: 'pipe',
      encoding: 'utf8',
    })
    return snippets.length
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let allMarkdown = [join(packageRoot, 'README.md')]
  let docsDir = join(packageRoot, 'docs')
  if (existsSync(docsDir)) allMarkdown.push(...collectMarkdown(docsDir))

  let broken = findBrokenLinks(allMarkdown)
  if (broken.length > 0) {
    console.error(
      `Broken documentation links (${broken.length}):\n${broken.map((b) => `  - ${b}`).join('\n')}`,
    )
    process.exit(1)
  }

  let authoredMarkdown = [join(packageRoot, 'README.md')]
  if (existsSync(docsDir)) {
    authoredMarkdown.push(...collectMarkdown(docsDir, [join(docsDir, 'api')]))
  }

  let snippetCount = typecheckSnippets(authoredMarkdown)
  console.log(`docs:check OK (${allMarkdown.length} markdown files, ${snippetCount} TS/TSX snippets)`)
}
