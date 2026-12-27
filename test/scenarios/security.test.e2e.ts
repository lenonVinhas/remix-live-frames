import * as assert from 'remix/assert'
import { createTestServer } from 'remix/node-fetch-server/test'
import { describe, it } from 'remix/test'

import { sanitizeFragmentHtml } from '../../src/client/patch.ts'
import { createLiveFrameBroker, createLiveFramesHandler } from '../../src/server/index.ts'
import { createScenarioApp } from './app.tsx'

const X = 'window.__xss=(window.__xss||[]).concat(NAME)'

/** Known vectors. `X` is replaced by code that records which one ran. */
const CORPUS: Record<string, string> = {
  imgError: `<img src=x onerror="X">`,
  svgLoad: `<svg onload="X"></svg>`,
  script: `<script>X</script>`,
  nestedScript: `<scr<script></script>ipt>X</script>`,
  slashAttr: `<img/src=x/onerror=X>`,
  upperCase: `<IMG SRC=x OnErRoR="X">`,
  details: `<details open ontoggle="X">d</details>`,
  autofocus: `<input autofocus onfocus="X">`,
  jsLink: `<a href="javascript:X">a</a>`,
  entityLink: `<a href="jav&#x09;ascript&colon;X">a</a>`,
  iframeSrcdoc: `<iframe srcdoc="<script>parent.X</script>"></iframe>`,
  objectData: `<object data="javascript:X"></object>`,
  metaRefresh: `<meta http-equiv="refresh" content="0;url=javascript:X">`,
  mathMxss: `<math><mtext><table><mglyph><style><img src=x onerror="X">`,
  svgStyleMxss: `<svg></p><style><a id="</style><img src=x onerror='X'>">`,
  noscriptMxss: `<noscript><p title="</noscript><img src=x onerror='X'>">`,
  templateNested: `<template><img src=x onerror="X"></template>`,
  svgAnimate: `<svg><a><animate attributeName=href values="javascript:X" /><text x=9 y=9>t</text></a></svg>`,
  clobberChildren: `<form><input name="children"><img src=x onerror="X"></form>`,
  clobberAttributes: `<form onfocus="X" onclick="X" tabindex="0"><input name="attributes">f</form>`,
  clobberTagName: `<form><input name="tagName"><img src=x onerror="X"></form>`,
  clobberRemoveAttribute: `<form onclick="X"><input name="removeAttribute">f</form>`,
  clobberAction: `<form action="javascript:X"><input name="attributes"><button>go</button></form>`,
  clobberHost: `<input name="replaceChildren"><input name="append"><input name="childNodes"><input name="prepend">`,
  clobberNested: `<form><input name="children"><div><a href="javascript:X">a</a></div></form>`,
}

const CONTAINERS = ['div', 'svg', 'math', 'tbody', 'form']

async function start(t: any) {
  let app = await createScenarioApp()
  let server = await createTestServer(app.fetch)
  let page = await t.serve({
    baseUrl: server.baseUrl,
    async close() {
      await app.close()
      await server.close()
    },
  })
  return { app, page, baseUrl: server.baseUrl as string }
}

/** Lists what is forbidden but present under `root`, reading through the DOM prototypes. */
const INSPECT = `(root) => {
  let get = (name) => Object.getOwnPropertyDescriptor(Element.prototype, name).get
  let found = []
  for (let el of root.querySelectorAll('*')) {
    let tag = get('localName').call(el)
    if (['script', 'iframe', 'object', 'embed', 'base', 'link', 'animate', 'set'].includes(tag)) found.push(tag)
    for (let attr of get('attributes').call(el)) {
      if (attr.name.startsWith('on')) found.push(tag + '[' + attr.name + ']')
      if (/^(href|action|formaction|src|xlink:href)$/.test(attr.name) && /^\\s*javascript:/i.test(attr.value.replace(/[\\u0000-\\u0020]/g, ''))) found.push(tag + '[' + attr.name + '=js]')
    }
  }
  return found
}`

describe('1E security', () => {
  it('37 no known vector survives or runs, in any container', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
    let vectors = Object.entries(CORPUS).map(([name, html]) => [name, html.replaceAll('X', X.replace('NAME', `'${name}'`))])
    let survivors = await page.evaluate(
      async ({ vectors, containers, inspect }: any) => {
        let { applyFramePatch } = await import('/assets/src/client/patch.ts' as string)
        let check = eval(inspect)
        let found: Record<string, string[]> = {}
        for (let tag of containers) {
          for (let [name, html] of vectors) {
            let host =
              tag === 'svg'
                ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                : tag === 'math'
                  ? document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math')
                  : document.createElement(tag)
            document.body.append(host)
            let threw = await applyFramePatch({ mode: 'append', html }, { element: host }).then(
              () => false,
              () => true,
            )
            for (let mode of ['append', 'replace']) {
              threw ||= await applyFramePatch({ mode, html }, { element: host }).then(() => false, () => true)
            }
            let left = check(host)
            if (threw) left.push('threw')
            if (left.length) found[`${tag}:${name}`] = left
            for (let el of host.querySelectorAll('*'))
              for (let type of ['mouseover', 'focus', 'click']) el.dispatchEvent(new Event(type))
          }
        }
        return found
      },
      { vectors, containers: CONTAINERS, inspect: INSPECT },
    )
    await page.waitForTimeout(1000)
    let ran = await page.evaluate(() => [...new Set((window as any).__xss ?? [])])
    assert.deepEqual({ survivors, ran }, { survivors: {}, ran: [] }, JSON.stringify({ survivors, ran }))
  })

  it('37c the allowlist sanitizer keeps only what it lists', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
    let kept: Record<string, string> = await page.evaluate(async () => {
      let { createAllowlistSanitizer } = await import('/assets/src/client/allowlist.ts' as string)
      let clean = createAllowlistSanitizer()
      let extended = createAllowlistSanitizer({ tags: ['img', 'style', 'svg'], attributes: { img: ['src', 'alt'] } })
      return {
        text: clean('<p>Hi <strong>there</strong><br><em>you</em></p>'),
        unknown: clean('<section data-x="1"><custom-tag>kept text</custom-tag></section>'),
        attributes: clean('<p class="a" style="color:red" id="location" data-rmx-key="1">t</p>'),
        link: clean('<a href="https://remix.run" title="r" target="_blank" onclick="x()">go</a>'),
        relative: clean('<a href="/docs?a=1#b">go</a>'),
        schemes: clean('<a href="javascript:x()">a</a><a href="data:text/html,x">b</a><a href="ftp://h/f">c</a>'),
        dangerous: clean('a<script>x()</script><style>p{}</style><iframe></iframe><svg><text>s</text></svg>b'),
        comments: clean('a<!-- rmx:h:x -->b'),
        image: clean('<img src="https://h/i.png">'),
        optedIn: extended('<img src="https://h/i.png" alt="i" onerror="x()"><img src="javascript:x()">'),
        neverAllowed: extended('<style>p{}</style><svg onload="x()"></svg>'),
      }
    })
    assert.deepEqual(kept, {
      text: '<p>Hi <strong>there</strong><br><em>you</em></p>',
      unknown: 'kept text',
      attributes: '<p>t</p>',
      link: '<a href="https://remix.run" title="r" rel="noopener noreferrer nofollow">go</a>',
      relative: '<a href="/docs?a=1#b" rel="noopener noreferrer nofollow">go</a>',
      schemes: '<a rel="noopener noreferrer nofollow">a</a><a rel="noopener noreferrer nofollow">b</a><a rel="noopener noreferrer nofollow">c</a>',
      dangerous: 'ab',
      comments: 'ab',
      image: '',
      optedIn: '<img src="https://h/i.png" alt="i"><img>',
      neverAllowed: '',
    })
  })

  it('37d no known or fuzzed vector gets through the allowlist, in any container', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
    let vectors = Object.entries(CORPUS).map(([name, html]) => html.replaceAll('X', X.replace('NAME', `'${name}'`)))
    let failures = await page.evaluate(
      async ({ vectors, containers, inspect }: any) => {
        let { applyFramePatch } = await import('/assets/src/client/patch.ts' as string)
        let { createAllowlistSanitizer } = await import('/assets/src/client/allowlist.ts' as string)
        let sanitizeHtml = createAllowlistSanitizer({ tags: ['img', 'form', 'input'], attributes: { img: ['src'] } })
        let check = eval(inspect)
        let pieces = ['<img', '<a', '<svg', '<math', '<style>', '</style>', '<!--', '-->', '<', '>', '/', ' ', '"', "'",
          '=', ' src=x', ' href=', 'onerror', 'javascript:', '<table>', '<mglyph>', '<form>', 'x']
        let seed = 1
        let random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
        let inputs: string[] = [...vectors]
        for (let n = 0; n < 4000; n++) {
          let input = vectors[random(vectors.length)]
          for (let edits = 1 + random(4); edits > 0; edits--) {
            let at = random(input.length + 1)
            input = input.slice(0, at) + pieces[random(pieces.length)] + input.slice(at + random(3))
          }
          inputs.push(input)
        }
        let found: string[] = []
        for (let tag of containers) {
          let host =
            tag === 'svg'
              ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
              : tag === 'math'
                ? document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math')
                : document.createElement(tag)
          document.body.append(host)
          for (let html of inputs) {
            await applyFramePatch({ mode: 'replace', html }, { element: host, sanitizeHtml })
            let left = check(host)
            if (left.length) found.push(`${tag} ${left} ${html}`)
          }
        }
        return found.slice(0, 5)
      },
      { vectors, containers: CONTAINERS, inspect: INSPECT },
    )
    await page.waitForTimeout(1000)
    let ran = await page.evaluate(() => [...new Set((window as any).__xss ?? [])])
    assert.deepEqual({ failures, ran }, { failures: [], ran: [] }, JSON.stringify({ failures, ran }))
  })

  it('37b strips dangerous tags, handlers and URL schemes, and keeps the rest', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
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
        '<a href="https://remix.run">Good</a>',
        '</div>',
      ].join('')
    let clean: string = await page.evaluate(async (html: string) => {
      let { sanitizeFragmentHtml } = await import('/assets/src/client/patch.ts' as string)
      return sanitizeFragmentHtml(html)
    }, dirty)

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
    assert.ok(clean.includes('<p>Safe text</p>'))
    assert.ok(clean.includes('data-rmx-key="1"'))
    assert.ok(clean.includes('href="https://remix.run"'))
  })

  it('38 without a DOM, fuzzed input stays safe when a browser parses it', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
    let pieces = [
      '<img', '<a', '<svg', '<form', '<div', '<script', '</script>', '<style>', '</style>', '<!--', '-->', '<',
      '>', '/', ' ', '"', "'", '`', '=', ' src=x', ' href=', 'onerror', 'onclick=1', 'javascript:', 'alert(1)',
      '&#x09;', '&colon;', '\t', '\n', ' title=', 'x',
    ]
    let seed = 1
    let random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let seeds = Object.values(CORPUS).map((html) => html.replaceAll('X', 'alert(1)'))
    let outputs: Array<[string, string]> = []
    for (let n = 0; n < 40_000; n++) {
      let input = seeds[random(seeds.length)]!
      for (let edits = 1 + random(4); edits > 0; edits--) {
        let at = random(input.length + 1)
        input = input.slice(0, at) + pieces[random(pieces.length)] + input.slice(at + random(3))
      }
      let output = sanitizeFragmentHtml(input)
      if (output) outputs.push([input, output])
    }
    let failures = await page.evaluate(
      ({ outputs, inspect }: any) => {
        let check = eval(inspect)
        let bad: string[][] = []
        for (let [input, output] of outputs) {
          let template = document.createElement('template')
          template.innerHTML = output
          let left = check(template.content)
          if (left.length) bad.push([input, output, left.join()])
        }
        return { count: bad.length, samples: bad.slice(0, 3) }
      },
      { outputs, inspect: INSPECT },
    )
    assert.deepEqual(failures, { count: 0, samples: [] }, JSON.stringify(failures))
  })

  it('39 a forbidden topic in any form gets nothing', async (t) => {
    let broker = createLiveFrameBroker()
    let allowed = new Set(['mine'])
    let handler = createLiveFramesHandler(broker, {
      authorize: (_context, topics) => topics.every((topic) => allowed.has(topic)),
    })
    t.after(() => broker.close())
    let request = async (query: string) => {
      let url = new URL(`http://localhost/_live?${query}`)
      let response = await handler({ url, request: new Request(url), headers: new Headers() } as any)
      return response as Response
    }
    for (let query of [
      'topic=theirs',
      'topic=mine&topic=theirs',
      'topic=%20theirs%20',
      'topic=theirs&skipReplay=mine',
      'topic=mine&topic=theirs&lastEventId=x-1',
    ]) {
      assert.equal((await request(query)).status, 403, query)
    }
    let open = await request('topic=mine')
    assert.equal(open.status, 200)

    // Limit: authorization is checked when the stream opens, not while it stays open.
    let reader = open.body!.getReader()
    allowed.clear()
    await broker.publishUnsafeHtml('mine', 'x', 'after-revocation')
    let text = ''
    while (!text.includes('after-revocation')) text += new TextDecoder().decode((await reader.read()).value)
    await reader.cancel()
  })

  it('40 hostile topics and targets are refused or treated as plain text', async (t) => {
    let { app, baseUrl } = await start(t)
    for (let topic of ['a\nb', 'a\rb', 'a\u0000b', '', ' ', 'x'.repeat(129)]) {
      let response = await fetch(`${baseUrl}/_live/frames?topic=${encodeURIComponent(topic)}`)
      assert.equal(response.status, 400, JSON.stringify(topic))
      await assert.rejects(async () => app.broker.publishUnsafeHtml(topic, 'x', 'y'), RangeError)
    }
    for (let name of ['__proto__', 'constructor', '*', '</script>', 'a\u2028event: fake', '"; rm', 'ü 🙂']) {
      let patch = await app.broker.publishUnsafeHtml(name, name, 'y')
      assert.equal(patch.topic, name.trim())
      let controller = new AbortController()
      let response = await fetch(`${baseUrl}/_live/frames?topic=${encodeURIComponent(name)}`, { signal: controller.signal })
      assert.equal(response.status, 200, name)
      controller.abort()
    }
  })

  // Limit: the sanitizer is a blocklist. These are kept, so user-written HTML needs a stricter one.
  it('41 user HTML keeps style, same-origin forms and ids, and loses foreign targets', async (t) => {
    let { page } = await start(t)
    await page.goto('/s/widgets')
    let out = await page.evaluate(async () => {
      let { sanitizeFragmentHtml } = await import('/assets/src/client/patch.ts' as string)
      return sanitizeFragmentHtml(
        '<style>body{display:none}</style><form action="/pay"><input name="password" type="password"></form>' +
          '<form action="https://evil.example"><button formaction="//evil.example">x</button></form>' +
          '<input form="draft" name="role" value="admin"><a id="config" href="/x">c</a>',
      )
    })
    assert.ok(out.includes('<style>body{display:none}</style>'))
    assert.ok(out.includes('action="/pay"'))
    assert.ok(out.includes('form="draft"'))
    assert.ok(out.includes('id="config"'))
    assert.ok(!out.includes('evil.example'))
  })
})
