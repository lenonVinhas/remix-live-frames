# Function: sanitizeFragmentHtml()

> **sanitizeFragmentHtml**(`html`, `doc?`): `string`

Sanitizes an HTML fragment.

Removes `script`, `link`, `iframe`, `object`, `embed`, `applet`, `base`, SVG animation tags and `meta http-equiv=refresh`, all `on*` and `srcdoc` attributes, `action`/`formaction` pointing to another origin, and dangerous URLs (`javascript:`, `vbscript:`, scriptable `data:`) in URL attributes. Uses an inert `<template>`. Without a DOM the whole input is escaped, so it renders as text.

`<style>` is kept, because Remix `css()` emits it with server-rendered components.

## Parameters

### html

`string`

Untrusted fragment.

### doc?

`Document`

Document used to create the template. Defaults to the global `document`.

## Returns

`string`

Sanitized HTML (an empty string if sanitization cannot stabilize; escaped text without a DOM).
