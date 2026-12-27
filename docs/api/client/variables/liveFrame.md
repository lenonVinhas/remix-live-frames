# Variable: liveFrame

> `const` **liveFrame**: `MixinFactory`\<`HTMLElement`, \[`options`: [`LiveFrameMixinOptions`](../interfaces/LiveFrameMixinOptions.md)\], `ElementProps`\>

Mixin that subscribes its host element to a topic and target, and unsubscribes when the element is removed or the component is torn down.
Patches apply to that element, and a resync reloads the `<Frame>` around it.

## Example

```tsx
<ul mix={liveFrame({ topic: 'chat', target: 'messages' })} />
```
