# Interface: LiveFrameSubscription

A region subscribing to a topic and target.

## Properties

### element?

> `readonly` `optional` **element?**: `Element`

Host element for `append`, `prepend` and element-level `replace`.

***

### frame?

> `readonly` `optional` **frame?**: `FrameHandle`

Frame handle for `replace` and for reload on resync.

***

### onPatch?

> `readonly` `optional` **onPatch?**: (`patch`) => `void` \| `Promise`\<`void`\>

Called after a patch is applied.

#### Parameters

##### patch

[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)

#### Returns

`void` \| `Promise`\<`void`\>

***

### onResync?

> `readonly` `optional` **onResync?**: (`payload`) => `void` \| `Promise`\<`void`\>

Called when the server requests a resync.

#### Parameters

##### payload

[`LiveFrameResyncPayload`](../../shared/interfaces/LiveFrameResyncPayload.md)

#### Returns

`void` \| `Promise`\<`void`\>

***

### signal?

> `readonly` `optional` **signal?**: `AbortSignal`

Aborting unsubscribes.

***

### target

> `readonly` **target**: `string`

Target name patches must address.

***

### topic

> `readonly` **topic**: `string`

Topic to subscribe to.
