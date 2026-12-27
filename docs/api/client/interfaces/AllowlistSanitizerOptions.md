# Interface: AllowlistSanitizerOptions

Options for [createAllowlistSanitizer](../functions/createAllowlistSanitizer.md).

## Properties

### attributes?

> `readonly` `optional` **attributes?**: `Readonly`\<`Record`\<`string`, readonly `string`[]\>\>

Attributes allowed besides the defaults, per element. `'*'` means every allowed element.

***

### protocols?

> `readonly` `optional` **protocols?**: readonly `string`[]

URL schemes allowed besides `http:`, `https:` and `mailto:`. Include the colon.

***

### tags?

> `readonly` `optional` **tags?**: readonly `string`[]

Elements allowed besides the defaults.
