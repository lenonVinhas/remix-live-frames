# Type Alias: LiveFrameMode

> **LiveFrameMode** = `"replace"` \| `"append"` \| `"prepend"`

How a patch is applied to its target.

- `replace`: swap the target's content.
- `append` / `prepend`: insert at the end / start of a host element. A Remix `<Frame>` handle only supports `replace`.
