import * as assert from 'remix/assert'
import type { FrameHandle } from 'remix/component'
import { describe, it } from 'remix/test'

import { applyFramePatch, sanitizeFragmentHtml } from '../../src/client/index.ts'

describe('client/patch & XSS sanitization', () => {
  it('strips scripts, dangerous tags, inline event handlers, and javascript: URIs by default', () => {
    let dirty = [
      '<div class="card" data-rmx-key="1" onclick="alert(1)">',
      '<p>Safe text</p>',
      '<script>alert("xss")</script>',
      '<iframe src="https://evil.test"></iframe>',
      '<img src="x" onerror="alert(2)">',
      '<a href="javascript:alert(3)">Bad</a>',
      '<a href="data:text/html,<script>alert(4)</script>">BadData</a>',
      '<a href="data:image/svg+xml,<svg onload=alert(5)>">BadSvg</a>',
      '<a href="data:application/xhtml+xml,<html/>">BadXhtml</a>',
      '<a href="data:text/xml,<x/>">BadTextXml</a>',
      '<a href="data:application/xml,<x/>">BadAppXml</a>',
      '<a href="data&colon;text&sol;html,x">BadEncodedData</a>',
      '<a href="data:image/svg&plus;xml,<svg onload=alert(1)>">BadPlusSvg</a>',
      '<a href="&#106;avascript:alert(6)">BadEntity</a>',
      '<a href="&#x110000;https://safe.example">OutOfRangeHex</a>',
      '<a href="&#1114112;https://safe.example">OutOfRangeDec</a>',
      '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
      '<meta content=">" http-equiv="&#114;efresh">',
      '<svg><animate attributeName="href" values="javascript:alert(1)"></animate><animatetransform /><animatemotion /><set /></svg>',
      '<video poster="javascript:alert(1)"></video>',
      '<blockquote cite="javascript:alert(1)"></blockquote>',
      '<table background="javascript:alert(1)"></table>',
      '<img srcset="https://ok.example/a.png 1x, javascript:alert(1) 2x">',
      '<img srcset="https://ok.example/a.png 1x&#44; javascript:alert(1) 2x">',
      '<img srcset="https://ok.example/a.png 1x&comma; data:text/html,xss 2x">',
      '<img/onerror="alert(7)" src="x">',
      '<a title="x"onclick="alert(9)"href="javascript:alert(10)">Glued</a>',
      '<scr<script></script>ipt>alert(8)</script>',
      '<a href="https://remix.run">Good</a>',
      '</div>',
    ].join('')

    let clean = sanitizeFragmentHtml(dirty)

    assert.equal(clean.includes('<script'), false)
    assert.equal(clean.includes('<iframe'), false)
    assert.equal(clean.includes('<meta'), false)
    assert.equal(clean.includes('<animate'), false)
    assert.equal(clean.includes('<animatetransform'), false)
    assert.equal(clean.includes('<animatemotion'), false)
    assert.equal(clean.includes('<set'), false)
    assert.equal(clean.includes('onclick'), false)
    assert.equal(clean.includes('onerror'), false)
    assert.equal(clean.toLowerCase().includes('javascript:'), false)
    assert.equal(clean.toLowerCase().includes('data:text/html'), false)
    assert.equal(clean.toLowerCase().includes('data:image/svg+xml'), false)
    assert.equal(clean.toLowerCase().includes('data:application/xhtml+xml'), false)
    assert.equal(clean.toLowerCase().includes('data:text/xml'), false)
    assert.equal(clean.toLowerCase().includes('data:application/xml'), false)
    assert.equal(clean.includes('data&colon;'), false)
    assert.equal(clean.includes('&plus;xml'), false)
    assert.equal(clean.includes('&#106;avascript:'), false)
    assert.equal(clean.includes('poster='), false)
    assert.equal(clean.includes('cite='), false)
    assert.equal(clean.includes('background='), false)
    assert.equal(clean.includes('srcset='), false)
    assert.equal(clean.includes('alert(8)'), false)
    assert.ok(clean.includes('<p>Safe text</p>'))
    assert.ok(clean.includes('data-rmx-key="1"'))
    assert.ok(clean.includes('href="https://remix.run"'))
  })

  it('fails closed to empty string when nested tag reconstruction exceeds MAX_SANITIZE_PASSES', () => {
    let deepNested = `${'<scr'.repeat(11)}<script></script>${'ipt>alert(1)</script>'.repeat(11)}`
    assert.equal(sanitizeFragmentHtml(deepNested), '')
  })

  it('exercises sanitizeWithDom() on nested <template>, disallowed tags, on* attrs, and dangerous URLs', () => {
    class MockEl {
      attributesList: Array<{ name: string; value: string }>
      children: MockEl[]
      content?: { children: MockEl[] }
      removed = false

      constructor(
        public tagName: string,
        attrs: Record<string, string> = {},
        children: MockEl[] = [],
        templateChildren?: MockEl[],
      ) {
        this.attributesList = Object.entries(attrs).map(([name, value]) => ({ name, value }))
        this.children = children
        if (templateChildren) {
          this.content = { children: templateChildren }
        }
      }

      get attributes() {
        return this.attributesList
      }

      remove() {
        this.removed = true
      }

      removeAttribute(name: string) {
        this.attributesList = this.attributesList.filter((a) => a.name !== name)
      }

      serialize(): string {
        if (this.removed) return ''
        let attrStr = this.attributesList.map((a) => ` ${a.name}="${a.value}"`).join('')
        let inner = this.content
          ? this.content.children.map((c) => c.serialize()).join('')
          : this.children.map((c) => c.serialize()).join('')
        return `<${this.tagName}${attrStr}>${inner}</${this.tagName}>`
      }
    }

    let nestedScript = new MockEl('script')
    let nestedLink = new MockEl('a', {
      href: 'data:text/html,<script>alert(1)</script>',
      onclick: 'alert(2)',
      'data-rmx-key': 'k1',
    })
    let nestedTemplate = new MockEl('template', {}, [], [nestedScript, nestedLink])
    let badIframe = new MockEl('iframe', { srcdoc: '<script>x</script>' })
    let badMeta = new MockEl('meta', { 'http-equiv': 'refresh', content: '0;url=evil' })
    let safeMeta = new MockEl('meta', { name: 'description', content: 'ok' })
    let badAnimate = new MockEl('animate')
    let badSet = new MockEl('set')
    let badVideo = new MockEl('video', {
      poster: 'javascript:alert(1)',
      cite: 'javascript:alert(2)',
      background: 'javascript:alert(3)',
      srcset: 'https://ok.example/a.png 1x, javascript:alert(4) 2x',
    })
    let rootDiv = new MockEl('div', { class: 'safe', onload: 'evil()' }, [
      nestedTemplate,
      badIframe,
      badMeta,
      safeMeta,
      badAnimate,
      badSet,
      badVideo,
    ])

    let fakeDoc = {
      createElement(tag: string) {
        assert.equal(tag, 'template')
        return {
          content: { children: [rootDiv] },
          set innerHTML(_v: string) {},
          get innerHTML() {
            return rootDiv.serialize()
          },
        }
      },
    } as unknown as Document

    let result = sanitizeFragmentHtml('<ignored-by-mock>', fakeDoc)
    assert.equal(nestedScript.removed, true)
    assert.equal(badIframe.removed, true)
    assert.equal(badMeta.removed, true)
    assert.equal(safeMeta.removed, false)
    assert.equal(badAnimate.removed, true)
    assert.equal(badSet.removed, true)
    assert.equal(result.includes('onclick'), false)
    assert.equal(result.includes('onload'), false)
    assert.equal(result.includes('data:text/html'), false)
    assert.equal(result.includes('poster='), false)
    assert.equal(result.includes('cite='), false)
    assert.equal(result.includes('background='), false)
    assert.equal(result.includes('srcset='), false)
    assert.ok(result.includes('data-rmx-key="k1"'))
    assert.ok(result.includes('class="safe"'))
    assert.ok(result.includes('<meta name="description" content="ok">'))
  })

  it('delegates replace mode to FrameHandle.replace() with sanitized HTML', async () => {
    let received: string[] = []
    let frame = {
      src: '/demo',
      async replace(content: unknown) {
        received.push(String(content))
      },
      async reload() {
        return new AbortController().signal
      },
    } as unknown as FrameHandle

    await applyFramePatch(
      { mode: 'replace', html: '<p>Hi</p><script>evil()</script>' },
      { frame },
    )

    assert.equal(received.length, 1)
    assert.equal(received[0], '<p>Hi</p>')
  })

  it('throws a clear error when append/prepend is requested with only a FrameHandle and no host element', async () => {
    let frame = {
      src: '/demo',
      async replace() {},
      async reload() {
        return new AbortController().signal
      },
    } as unknown as FrameHandle

    await assert.rejects(
      () => applyFramePatch({ mode: 'append', html: '<li>Item</li>' }, { frame }),
      /element/i,
    )
  })

  it('applies replace, append, and prepend onto a host element adapter', async () => {
    // Minimal Element-like DOM fake for Node server-runner tests
    class FakeNode {
      constructor(public html: string) {}
    }

    let children: FakeNode[] = [new FakeNode('<li>initial</li>')]
    let fakeElement = {
      ownerDocument: {
        createElement() {
          let inner = ''
          return {
            set innerHTML(val: string) {
              inner = val
            },
            get content() {
              return new FakeNode(inner)
            },
          }
        },
      },
      replaceChildren(node: FakeNode) {
        children = [node]
      },
      append(node: FakeNode) {
        children.push(node)
      },
      prepend(node: FakeNode) {
        children.unshift(node)
      },
    } as unknown as Element

    await applyFramePatch({ mode: 'append', html: '<li>last</li>' }, { element: fakeElement })
    assert.deepEqual(
      children.map((c) => c.html),
      ['<li>initial</li>', '<li>last</li>'],
    )

    await applyFramePatch({ mode: 'prepend', html: '<li>first</li>' }, { element: fakeElement })
    assert.deepEqual(
      children.map((c) => c.html),
      ['<li>first</li>', '<li>initial</li>', '<li>last</li>'],
    )

    await applyFramePatch({ mode: 'replace', html: '<li>only</li>' }, { element: fakeElement })
    assert.deepEqual(
      children.map((c) => c.html),
      ['<li>only</li>'],
    )
  })
})
