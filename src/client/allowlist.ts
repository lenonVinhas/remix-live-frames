import { escapeHtml, member } from './patch.ts'
import { parseInto } from './trusted.ts'

/** Options for {@link createAllowlistSanitizer}. */
export interface AllowlistSanitizerOptions {
  /** Elements allowed besides the defaults. */
  readonly tags?: readonly string[]
  /** Attributes allowed besides the defaults, per element. `'*'` means every allowed element. */
  readonly attributes?: Readonly<Record<string, readonly string[]>>
  /** URL schemes allowed besides `http:`, `https:` and `mailto:`. Include the colon. */
  readonly protocols?: readonly string[]
}

const DEFAULT_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'del', 'div', 'dl', 'dt', 'em', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'small', 'span',
  'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul',
]
const DEFAULT_ATTRIBUTES: Record<string, readonly string[]> = {
  '*': ['title', 'lang', 'dir'],
  a: ['href'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  time: ['datetime'],
}
// Their content is not text for a reader, or changes how the rest is parsed. No option allows them.
const REMOVED_WHOLE = new Set([
  'script', 'style', 'svg', 'math', 'template', 'iframe', 'object', 'embed', 'applet', 'noscript', 'noembed',
  'noframes', 'xmp', 'plaintext', 'title', 'textarea', 'select', 'base', 'link', 'meta', 'frame', 'frameset',
])
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'formaction', 'poster', 'cite', 'background'])
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'
const MAX_PASSES = 10

/**
 * Creates a sanitizer that keeps only listed elements and attributes, for HTML written by users. Pass it as the
 * client's `sanitizeHtml`. The default one removes what is known to be dangerous instead, and keeps the rest.
 *
 * An element that is not listed is replaced by its content; scripts, styles, `<svg>`, `<math>` and the like are
 * removed with it. Comments go, and links get `rel="noopener noreferrer nofollow"`. Without a DOM the input is
 * escaped.
 *
 * @example
 * ```ts
 * let client = createLiveFrameClient({ endpointUrl: '/_live/frames', sanitizeHtml: createAllowlistSanitizer() })
 * ```
 */
export function createAllowlistSanitizer(options: AllowlistSanitizerOptions = {}): (html: string) => string {
  let tags = new Set([...DEFAULT_TAGS, ...(options.tags ?? [])].map((tag) => tag.toLowerCase()))
  let protocols = new Set(['http:', 'https:', 'mailto:', ...(options.protocols ?? [])])
  let attributes = new Map<string, Set<string>>()
  for (let list of [DEFAULT_ATTRIBUTES, options.attributes ?? {}]) {
    for (let [tag, names] of Object.entries(list)) {
      let set = attributes.get(tag) ?? new Set<string>()
      for (let name of names) set.add(name.toLowerCase())
      attributes.set(tag, set)
    }
  }

  function isAllowedUrl(value: string): boolean {
    try {
      // The browser ignores these characters inside a scheme.
      return protocols.has(new URL(value.replace(/[\u0000-\u0020]+/g, ''), 'https://relative.invalid/').protocol)
    } catch {
      return false
    }
  }

  function clean(parent: Node): void {
    for (let node of Array.from(member(parent, 'childNodes'))) {
      let type = member(node, 'nodeType')
      if (type === 3) continue
      if (type !== 1) {
        member(parent as Element, 'removeChild')(node)
        continue
      }
      let element = node as Element
      let tag = member(element, 'localName')
      if (member(element, 'namespaceURI') !== HTML_NAMESPACE || REMOVED_WHOLE.has(tag)) {
        member(element, 'remove')()
        continue
      }
      clean(element)
      if (!tags.has(tag)) {
        member(element, 'replaceWith')(...Array.from(member(element, 'childNodes')))
        continue
      }
      for (let attribute of Array.from(member(element, 'attributes'))) {
        let name = attribute.name.toLowerCase()
        let listed = attributes.get('*')?.has(name) || attributes.get(tag)?.has(name)
        if (!listed || name.startsWith('on') || (URL_ATTRIBUTES.has(name) && !isAllowedUrl(attribute.value))) {
          member(element, 'removeAttribute')(attribute.name)
        }
      }
      if (tag === 'a') member(element, 'setAttribute')('rel', 'noopener noreferrer nofollow')
    }
  }

  return (html) => {
    if (typeof document === 'undefined') return escapeHtml(html)
    let template = document.createElement('template')
    let current = html
    // Repeated until stable, so that what was checked is what gets parsed when inserted.
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      parseInto(template, current)
      clean(template.content)
      let next = template.innerHTML
      if (next === current) return current
      current = next
    }
    return ''
  }
}
