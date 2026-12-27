import type { FrameHandle } from 'remix/component'

import type { LiveFramePatch } from '../shared/index.ts'
import { hasTrustedTypes, parseInto } from './trusted.ts'

/** Where and how {@link applyFramePatch} applies a patch. */
export interface ApplyFramePatchOptions {
  /** Frame handle. Supports `replace` only. */
  readonly frame?: FrameHandle
  /** Host element. Required for `append` and `prepend`; also used for `replace` when no frame is given. */
  readonly element?: Element
  /** Skip sanitization. **Unsafe** for untrusted HTML. Default `false`. */
  readonly trustScripts?: boolean
  /** Custom sanitizer replacing the built-in one. */
  readonly sanitizeHtml?: (html: string) => string
}

const DISALLOWED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'link',
  'animate',
  'animatetransform',
  'animatemotion',
  'set',
])
const URL_ATTRS = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'cite',
  'background',
  'srcset',
])
const DANGEROUS_URL_PATTERN =
  /^\s*(?:(?:javascript|vbscript)\s*:|data\s*:\s*(?:text\/(?:html|xml)|application\/(?:xhtml\+xml|xml)|image\/svg\+xml)\b)/i
const MAX_SANITIZE_PASSES = 10

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      let code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      let code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&colon;/gi, ':')
    .replace(/&sol;/gi, '/')
    .replace(/&plus;/gi, '+')
    .replace(/&comma;/gi, ',')
    .replace(/&semi;/gi, ';')
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
}

function isDangerousUrlValue(attrName: string, rawValue: string): boolean {
  let decodedValue = decodeBasicEntities(rawValue)
  if (attrName.toLowerCase() === 'srcset') {
    for (let candidate of decodedValue.split(',')) {
      let urlPart = candidate.trim().split(/\s+/)[0] ?? ''
      let normalized = urlPart.replace(/[\u0000-\u0020\u007f]+/g, '')
      if (DANGEROUS_URL_PATTERN.test(normalized)) {
        return true
      }
    }
    return false
  }

  let normalized = decodedValue.replace(/[\u0000-\u0020\u007f]+/g, '')
  return DANGEROUS_URL_PATTERN.test(normalized)
}

// Reads a DOM member from the prototype chain. A <form> lets a field named `children`, `attributes`
// or `remove` replace the member of the same name (DOM clobbering), which would hide content from
// the sanitizer.
export function member<T extends Node, K extends keyof T>(node: T, name: K): T[K] {
  for (let proto = Object.getPrototypeOf(node); proto; proto = Object.getPrototypeOf(proto)) {
    let descriptor = Object.getOwnPropertyDescriptor(proto, name)
    if (!descriptor) continue
    if (descriptor.get) return descriptor.get.call(node) as T[K]
    return (descriptor.value as Function).bind(node) as T[K]
  }
  let own = node[name]
  return typeof own === 'function' ? (own.bind(node) as T[K]) : own
}

function isDisallowedMetaElement(el: Element): boolean {
  if (member(el, 'tagName').toLowerCase() !== 'meta') return false
  for (let attr of Array.from(member(el, 'attributes'))) {
    if (
      attr.name.toLowerCase() === 'http-equiv' &&
      decodeBasicEntities(attr.value).trim().toLowerCase() === 'refresh'
    ) {
      return true
    }
  }
  return false
}

function isCrossOrigin(rawValue: string): boolean {
  let value = decodeBasicEntities(rawValue).replace(/[\u0000-\u001f]+/g, '').trim()
  let base = globalThis.location?.href ?? 'http://same-origin.invalid/'
  try {
    return new URL(value, base).origin !== new URL(base).origin
  } catch {
    return true
  }
}

/** A form may submit within the page's origin, never to another one. */
function isForeignFormTarget(attrName: string, value: string): boolean {
  return (attrName === 'action' || attrName === 'formaction') && isCrossOrigin(value)
}

// Removes what is not allowed from these elements and their descendants, in place.
function cleanElements(roots: Iterable<Element>): void {
  let stack: Element[] = Array.from(roots)
  while (stack.length > 0) {
    let el = stack.pop()!
    let tag = member(el, 'tagName').toLowerCase()
    if (DISALLOWED_TAGS.has(tag) || isDisallowedMetaElement(el)) {
      member(el, 'remove')()
      continue
    }

    for (let attr of Array.from(member(el, 'attributes'))) {
      let name = attr.name.toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') {
        member(el, 'removeAttribute')(attr.name)
        continue
      }
      if (
        (URL_ATTRS.has(name) && isDangerousUrlValue(name, attr.value)) ||
        isForeignFormTarget(name, attr.value)
      ) {
        member(el, 'removeAttribute')(attr.name)
      }
    }

    if (tag === 'template') {
      let nestedContent = (el as HTMLTemplateElement).content
      if (nestedContent && 'children' in nestedContent) {
        for (let child of Array.from(nestedContent.children)) {
          stack.push(child)
        }
      }
    }

    for (let child of Array.from(member(el, 'children'))) {
      stack.push(child)
    }
  }
}

function sanitizeTemplateNode(template: HTMLTemplateElement): string {
  cleanElements(template.content.children)
  return template.innerHTML
}

// The HTML parser is not round-trip safe: serialized markup can parse into a different tree, where
// text that looked harmless becomes a live element (mutation XSS). The result is only returned once
// parsing and cleaning it again changes nothing, so what was inspected is what gets inserted.
function sanitizeUntilStable(template: HTMLTemplateElement, html: string): string {
  let current = html
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass++) {
    parseInto(template, current)
    let next = sanitizeTemplateNode(template)
    if (next === current) return current
    current = next
  }
  return ''
}

// Without an HTML parser there is no reliable way to tell markup from text, so none of it is kept.
export function escapeHtml(html: string): string {
  return html
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Sanitizes an HTML fragment.
 *
 * Removes `script`, `link`, `iframe`, `object`, `embed`, `applet`, `base`, SVG animation tags and `meta http-equiv=refresh`, all `on*` and `srcdoc` attributes, `action`/`formaction` pointing to another origin, and dangerous URLs (`javascript:`, `vbscript:`, scriptable `data:`) in URL attributes. Uses an inert `<template>`. Without a DOM the whole input is escaped, so it renders as text.
 *
 * `<style>` is kept, because Remix `css()` emits it with server-rendered components.
 *
 * @param html - Untrusted fragment.
 * @param doc - Document used to create the template. Defaults to the global `document`.
 * @returns Sanitized HTML (an empty string if sanitization cannot stabilize; escaped text without a DOM).
 */
export function sanitizeFragmentHtml(html: string, doc?: Document): string {
  let targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (targetDoc && typeof targetDoc.createElement === 'function') {
    let template = targetDoc.createElement('template')
    if (template && 'content' in template && template.content && 'children' in template.content) {
      return sanitizeUntilStable(template as HTMLTemplateElement, html)
    }
  }
  return escapeHtml(html)
}

const FOREIGN_WRAPPERS: Record<string, string> = {
  'http://www.w3.org/2000/svg': 'svg',
  'http://www.w3.org/1998/Math/MathML': 'math',
}

function parseTemplateFragment(element: Element, html: string, clean: boolean): DocumentFragment {
  let doc = element.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined)
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('Cannot parse HTML fragment: missing ownerDocument')
  }
  let template = doc.createElement('template') as HTMLTemplateElement
  let wrapper =
    element.localName === 'foreignObject' ? undefined : FOREIGN_WRAPPERS[element.namespaceURI ?? '']
  if (!wrapper) {
    parseInto(template, html)
    return template.content
  }

  // Inside <svg> or <math> the same text parses differently, so parse it there and clean the
  // resulting nodes, which are exactly the ones inserted.
  parseInto(template, `<${wrapper}>${html}</${wrapper}>`)
  let root = template.content.firstElementChild!
  if (clean) cleanElements(root.children)
  let fragment = doc.createDocumentFragment()
  fragment.append(...Array.from(root.childNodes))
  return fragment
}

// Nodes added by `append`/`prepend`. A hydrated component does not know them, so its re-render
// after a `<Frame>` reload would leave them next to the freshly rendered ones.
// Weak, so that a node the application removes can be collected.
const insertedByPatches = new WeakMap<Element, WeakSet<ChildNode>>()

function rememberInsertedNodes(element: Element, nodes: ChildNode[]): void {
  let inserted = insertedByPatches.get(element) ?? new WeakSet()
  for (let node of nodes) inserted.add(node)
  insertedByPatches.set(element, inserted)
}

/** Nodes that patches have added to `element` so far. */
export function patchedNodes(element: Element): ChildNode[] {
  let inserted = insertedByPatches.get(element)
  if (!inserted) return []
  return Array.from(member(element, 'childNodes') ?? []).filter((node) => inserted.has(node))
}

/** Removes nodes previously added by patches. */
export function removePatchedNodes(element: Element, nodes: readonly ChildNode[]): void {
  for (let node of nodes) {
    insertedByPatches.get(element)?.delete(node)
    member(node, 'remove')()
  }
}

// `FrameHandle.replace` assigns strings to `innerHTML`, which Trusted Types refuses, but takes nodes as they are.
function frameContent(html: string): string | DocumentFragment {
  if (!hasTrustedTypes() || typeof document === 'undefined') return html
  let template = document.createElement('template')
  parseInto(template, html.trim())
  // As Remix does: fallback markup must stay inactive.
  for (let noscript of Array.from(template.content.querySelectorAll('noscript'))) noscript.replaceChildren()
  return template.content
}

/**
 * Sanitizes (unless disabled) and applies a patch.
 *
 * @param patch - Mode and HTML to apply.
 * @param options - Target frame or element and sanitizer settings.
 * @throws {Error} If neither `frame` nor `element` is available, or `append`/`prepend` is requested without an `element`.
 * @throws {TypeError} If the mode is unsupported.
 */
export async function applyFramePatch(
  patch: Pick<LiveFramePatch, 'mode' | 'html' | 'rendered'>,
  options: ApplyFramePatchOptions,
): Promise<void> {
  // The server's own render goes through a frame untouched: Remix hydrates only what enters by one, and reads
  // the components from markers and a data script that sanitizing would remove.
  let isRender = patch.rendered === true && patch.mode === 'replace' && Boolean(options.frame)
  let safeHtml = isRender
    ? patch.html
    : options.sanitizeHtml
    ? options.sanitizeHtml(patch.html)
    : options.trustScripts
      ? patch.html
      : sanitizeFragmentHtml(patch.html, options.element?.ownerDocument)

  let clean = !options.sanitizeHtml && !options.trustScripts

  if (patch.mode === 'replace') {
    if (options.frame) {
      // `FrameContent` does not list `DocumentFragment`, but the runtime renders one as it is. The
      // Trusted Types browser test fails if a Remix release stops doing so.
      await options.frame.replace(frameContent(safeHtml) as string)
      return
    }
    if (options.element) {
      let fragment = parseTemplateFragment(options.element, safeHtml, clean)
      member(options.element, 'replaceChildren')(fragment)
      insertedByPatches.delete(options.element)
      return
    }
    throw new Error('Live frame patch requires either a FrameHandle or a host Element')
  }

  if (patch.mode === 'append' || patch.mode === 'prepend') {
    if (!options.element) {
      throw new Error(
        `Live frame patch mode "${patch.mode}" requires a host Element (Remix <Frame> is comment-bounded and exposes only replace()/reload()). Attach the liveFrame() mixin to a container element or supply an element option.`,
      )
    }

    let fragment = parseTemplateFragment(options.element, safeHtml, clean)
    rememberInsertedNodes(options.element, Array.from(fragment.childNodes ?? []))
    if (patch.mode === 'append') {
      member(options.element, 'append')(fragment)
    } else {
      member(options.element, 'prepend')(fragment)
    }
    return
  }

  throw new TypeError(`Unsupported live frame patch mode: ${String(patch.mode)}`)
}
