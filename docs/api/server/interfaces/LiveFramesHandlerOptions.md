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

### heartbeatIntervalMs?

> `readonly` `optional` **heartbeatIntervalMs?**: `number` \| `null`

Overrides the broker heartbeat for this endpoint.

***

### maxTopics?

> `readonly` `optional` **maxTopics?**: `number`

Maximum distinct topics per connection. Default `32`.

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
