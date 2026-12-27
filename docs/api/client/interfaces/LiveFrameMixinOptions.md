# Interface: LiveFrameMixinOptions

Options for the [liveFrame](../variables/liveFrame.md) mixin.

## Properties

### client?

> `readonly` `optional` **client?**: [`LiveFrameClient`](LiveFrameClient.md)

Client to use. Default: the one provided by an ancestor `<LiveFrameProvider>`.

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

Called when the server requests a resync. Giving it replaces the automatic reload of the enclosing `<Frame>`.

#### Parameters

##### payload

[`LiveFrameResyncPayload`](../../shared/interfaces/LiveFrameResyncPayload.md)

#### Returns

`void` \| `Promise`\<`void`\>

***

### target

> `readonly` **target**: `string`

Target name patches must address.

***

### topic

> `readonly` **topic**: `string`

Topic to subscribe to.
