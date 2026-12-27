import type { FrameHandle } from 'remix/component'

import type { LiveFramePatch } from '../shared/index.ts'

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

function isDisallowedMetaElement(el: Element): boolean {
  if (el.tagName.toLowerCase() !== 'meta') return false
  for (let attr of Array.from(el.attributes)) {
    if (
      attr.name.toLowerCase() === 'http-equiv' &&
      decodeBasicEntities(attr.value).trim().toLowerCase() === 'refresh'
    ) {
      return true
    }
  }
  return false
}

function sanitizeTemplateNode(template: HTMLTemplateElement): string {
  let stack: Element[] = Array.from(template.content.children)
  while (stack.length > 0) {
    let el = stack.pop()!
    let tag = el.tagName.toLowerCase()
    if (DISALLOWED_TAGS.has(tag) || isDisallowedMetaElement(el)) {
      el.remove()
      continue
    }

    for (let attr of Array.from(el.attributes)) {
      let name = attr.name.toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name)
        continue
      }
      if (URL_ATTRS.has(name) && isDangerousUrlValue(name, attr.value)) {
        el.removeAttribute(attr.name)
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

    for (let child of Array.from(el.children)) {
      stack.push(child)
    }
  }

  return template.innerHTML
}

function sanitizeWithoutDom(html: string): string {
  let current = html
  let stabilized = false

  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass++) {
    let next = current.replace(
      /<(script|iframe|object|applet|animate|animatetransform|animatemotion|set)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      '',
    )
    if (next === current) {
      stabilized = true
      break
    }
    current = next
  }

  if (!stabilized) {
    return ''
  }

  stabilized = false
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass++) {
    let next = current
      .replace(
        /<\/?(script|iframe|object|embed|applet|base|animate|animatetransform|animatemotion|set)\b[^>]*\/?>/gi,
        '',
      )
      .replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => {
        let m = /(?:[\s/]+|(?<=["']))http-equiv\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(
          tag,
        )
        if (!m) return tag
        let val = decodeBasicEntities(m[1] ?? m[2] ?? m[3] ?? '')
          .trim()
          .toLowerCase()
        return val === 'refresh' ? '' : tag
      })
      .replace(/(?:[\s/]+|(?<=["']))(?:on[a-z]+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ' ')
      .replace(
        /(?:[\s/]+|(?<=["']))(href|src|xlink:href|action|formaction|poster|cite|background|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        (match, attr: string, dq?: string, sq?: string, uq?: string) => {
          let val = dq ?? sq ?? uq ?? ''
          return isDangerousUrlValue(attr, val) ? ' ' : match
        },
      )

    if (next === current) {
      stabilized = true
      break
    }
    current = next
  }

  if (!stabilized) {
    return ''
  }

  return current
}

/**
 * Sanitizes an HTML fragment.
 *
 * Removes `script`, `iframe`, `object`, `embed`, `applet`, `base`, SVG animation tags and `meta http-equiv=refresh`, all `on*` and `srcdoc` attributes, and dangerous URLs (`javascript:`, `vbscript:`, scriptable `data:`) in URL attributes. Uses an inert `<template>` when a DOM is available, and a fail-closed text fallback otherwise.
 *
 * @param html - Untrusted fragment.
 * @param doc - Document used to create the template. Defaults to the global `document`.
 * @returns Sanitized HTML (an empty string if sanitization cannot stabilize).
 */
export function sanitizeFragmentHtml(html: string, doc?: Document): string {
  let targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (targetDoc && typeof targetDoc.createElement === 'function') {
    let template = targetDoc.createElement('template')
    if (template && 'content' in template && template.content && 'children' in template.content) {
      template.innerHTML = html
      return sanitizeTemplateNode(template as HTMLTemplateElement)
    }
  }
  return sanitizeWithoutDom(html)
}

function parseTemplateFragment(element: Element, html: string): DocumentFragment {
  let doc = element.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined)
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('Cannot parse HTML fragment: missing ownerDocument')
  }
  let template = doc.createElement('template') as HTMLTemplateElement
  template.innerHTML = html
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
  patch: Pick<LiveFramePatch, 'mode' | 'html'>,
  options: ApplyFramePatchOptions,
): Promise<void> {
  let safeHtml = options.sanitizeHtml
    ? options.sanitizeHtml(patch.html)
    : options.trustScripts
      ? patch.html
      : sanitizeFragmentHtml(patch.html, options.element?.ownerDocument)

  if (patch.mode === 'replace') {
    if (options.frame) {
      await options.frame.replace(safeHtml)
      return
    }
    if (options.element) {
      let fragment = parseTemplateFragment(options.element, safeHtml)
      options.element.replaceChildren(fragment)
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

    let fragment = parseTemplateFragment(options.element, safeHtml)
    if (patch.mode === 'append') {
      options.element.append(fragment)
    } else {
      options.element.prepend(fragment)
    }
    return
  }

  throw new TypeError(`Unsupported live frame patch mode: ${String(patch.mode)}`)
}
