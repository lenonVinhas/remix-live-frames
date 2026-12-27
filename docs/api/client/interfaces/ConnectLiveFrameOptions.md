# Interface: ConnectLiveFrameOptions

Options for [connectLiveFrame](../functions/connectLiveFrame.md).

## Properties

### client

> `readonly` **client**: [`LiveFrameClient`](LiveFrameClient.md)

Client to subscribe with.

***

### element?

> `readonly` `optional` **element?**: `Element`

Optional host element for `append` and `prepend`.

***

### frame

> `readonly` **frame**: `FrameHandle`

Frame handle patches are applied through (`replace` only).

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
