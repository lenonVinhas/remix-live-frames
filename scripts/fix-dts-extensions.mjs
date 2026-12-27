import { existsSync, readdirSync, realpathSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SPECIFIER_PATTERN =
  /((?:from|export\s+(?:\*|type\s+\*|\{[^}]*\}|type\s+\{[^}]*\})\s+from|import)\s*['"]\.{1,2}\/[^'"]+)\.(?:(m|c)?ts|tsx)(['"])/g
const IMPORT_CALL_PATTERN =
  /(import\s*\(\s*['"]\.{1,2}\/[^'"]+)\.(?:(m|c)?ts|tsx)(['"]\s*(?:,|\)))/g

function mapExtension(_match, prefix, modPrefix, quote) {
  let ext = modPrefix === 'm' ? '.mjs' : modPrefix === 'c' ? '.cjs' : '.js'
  return `${prefix}${ext}${quote}`
}

export function rewriteDtsSpecifiers(content) {
  return content
    .replace(SPECIFIER_PATTERN, mapExtension)
    .replace(IMPORT_CALL_PATTERN, mapExtension)
}

function walk(dir) {
  let files = []
  for (let entry of readdirSync(dir)) {
    let full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      files.push(...walk(full))
    } else if (full.endsWith('.d.ts')) {
      files.push(full)
    }
  }
  return files
}

let isEntrypoint = false
if (process.argv[1] !== undefined) {
  try {
    isEntrypoint =
      realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    isEntrypoint = false
  }
}

if (isEntrypoint) {
  let distDir = fileURLToPath(new URL('../dist', import.meta.url))
  if (existsSync(distDir) && statSync(distDir).isDirectory()) {
    for (let file of walk(distDir)) {
      let content = readFileSync(file, 'utf8')
      let updated = rewriteDtsSpecifiers(content)
      if (updated !== content) {
        writeFileSync(file, updated, 'utf8')
      }
    }
  }
}
