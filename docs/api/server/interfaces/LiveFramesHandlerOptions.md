# Interface: LiveFramesHandlerOptions

Options for [createLiveFramesHandler](../functions/createLiveFramesHandler.md).

## Properties

### authorize?

> `readonly` `optional` **authorize?**: (`context`, `topics`) => `boolean` \| `Response` \| `Promise`\<`boolean` \| `Response`\>

Called with the validated topics before streaming. Return `false` for a `403`, a `Response` to send your own, or `true` to allow.

#### Parameters

##### context

`RequestContext`\<`any`, `any`\>

##### topics

readonly `string`[]

#### Returns

`boolean` \| `Response` \| `Promise`\<`boolean` \| `Response`\>

***

### connectionKey?

> `readonly` `optional` **connectionKey?**: (`context`) => `string` \| `Promise`\<`string` \| `undefined`\> \| `undefined`

Who the request is from, usually a user ID from the session. Enables per-key limits and `broker.disconnect()`.

#### Parameters

##### context

`RequestContext`\<`any`, `any`\>

#### Returns

`string` \| `Promise`\<`string` \| `undefined`\> \| `undefined`

***

### heartbeatIntervalMs?

> `readonly` `optional` **heartbeatIntervalMs?**: `number` \| `null`

Overrides the broker heartbeat for this endpoint.

***

### maxTopics?

> `readonly` `optional` **maxTopics?**: `number`

Most topics served per connection. The rest are left out and named in `live-frame:rejected`. Default `32`.

***

### resolveTopics?

> `readonly` `optional` **resolveTopics?**: (`context`) => readonly `string`[]

Derives topics from the request instead of the `topic` query parameters, for example from the session. Return an empty array for a `400`.

#### Parameters

##### context

`RequestContext`\<`any`, `any`\>

#### Returns

readonly `string`[]

***

### retryMs?

> `readonly` `optional` **retryMs?**: `number` \| `null`

Overrides the broker `retry:` hint for this endpoint.
