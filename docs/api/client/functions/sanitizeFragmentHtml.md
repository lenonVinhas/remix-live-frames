# Function: sanitizeFragmentHtml()

> **sanitizeFragmentHtml**(`html`, `doc?`): `string`

Sanitizes an HTML fragment.

Removes `script`, `iframe`, `object`, `embed`, `applet`, `base`, SVG animation tags and `meta http-equiv=refresh`, all `on*` and `srcdoc` attributes, and dangerous URLs (`javascript:`, `vbscript:`, scriptable `data:`) in URL attributes. Uses an inert `<template>` when a DOM is available, and a fail-closed text fallback otherwise.

## Parameters

### html

`string`

Untrusted fragment.

### doc?

`Document`

Document used to create the template. Defaults to the global `document`.

## Returns

`string`

Sanitized HTML (an empty string if sanitization cannot stabilize).
