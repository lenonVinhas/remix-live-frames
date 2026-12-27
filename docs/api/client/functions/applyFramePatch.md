# Function: applyFramePatch()

> **applyFramePatch**(`patch`, `options`): `Promise`\<`void`\>

Sanitizes (unless disabled) and applies a patch.

## Parameters

### patch

`Pick`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md), `"mode"` \| `"html"` \| `"rendered"`\>

Mode and HTML to apply.

### options

[`ApplyFramePatchOptions`](../interfaces/ApplyFramePatchOptions.md)

Target frame or element and sanitizer settings.

## Returns

`Promise`\<`void`\>

## Throws

If neither `frame` nor `element` is available, or `append`/`prepend` is requested without an `element`.

## Throws

If the mode is unsupported.
