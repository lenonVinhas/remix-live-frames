# Variable: liveStatus

> `const` **liveStatus**: `MixinFactory`\<`HTMLElement`, \[`options?`: [`LiveStatusOptions`](../interfaces/LiveStatusOptions.md)\], `ElementProps`\>

Mixin that keeps the state of the connection on its host element, so that a page can show it is no longer live
with CSS alone. It sets `data-live-status` to the client's `status`, and `data-live-rejected` to the number of
topics that are not being served, when there are any.

The attributes exist only in the browser: style their absence like `connecting`.

## Example

```tsx
<p role="status" mix={liveStatus()}>Reconnecting…</p>
```
