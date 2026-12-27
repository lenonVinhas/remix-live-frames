export interface ExtractedSnippet {
  file: string
  lang: string
  index: number
  code: string
}

export function findBrokenLinks(files: readonly string[]): string[]
export function extractTsSnippets(files: readonly string[]): ExtractedSnippet[]
export function typecheckSnippets(files: readonly string[]): number
