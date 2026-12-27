# Function: createAllowlistSanitizer()

> **createAllowlistSanitizer**(`options?`): (`html`) => `string`

Creates a sanitizer that keeps only listed elements and attributes, for HTML written by users. Pass it as the
client's `sanitizeHtml`. The default one removes what is known to be dangerous instead, and keeps the rest.

An element that is not listed is replaced by its content; scripts, styles, `<svg>`, `<math>` and the like are
removed with it. Comments go, and links get `rel="noopener noreferrer nofollow"`. Without a DOM the input is
escaped.

## Parameters

### options?

[`AllowlistSanitizerOptions`](../interfaces/AllowlistSanitizerOptions.md) = `{}`

## Returns

(`html`) => `string`

## Example

```ts
let client = createLiveFrameClient({ endpointUrl: '/_live/frames', sanitizeHtml: createAllowlistSanitizer() })
```
