# Interface: ApplyFramePatchOptions

Where and how [applyFramePatch](../functions/applyFramePatch.md) applies a patch.

## Properties

### element?

> `readonly` `optional` **element?**: `Element`

Host element. Required for `append` and `prepend`; also used for `replace` when no frame is given.

***

### frame?

> `readonly` `optional` **frame?**: `FrameHandle`

Frame handle. Supports `replace` only.

***

### sanitizeHtml?

> `readonly` `optional` **sanitizeHtml?**: (`html`) => `string`

Custom sanitizer replacing the built-in one.

#### Parameters

##### html

`string`

#### Returns

`string`

***

### trustScripts?

> `readonly` `optional` **trustScripts?**: `boolean`

Skip sanitization. **Unsafe** for untrusted HTML. Default `false`.
