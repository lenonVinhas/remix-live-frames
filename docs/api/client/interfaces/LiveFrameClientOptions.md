# Interface: LiveFrameClientOptions

Options for [createLiveFrameClient](../functions/createLiveFrameClient.md).

## Properties

### backoff?

> `readonly` `optional` **backoff?**: [`BackoffOptions`](../../shared/interfaces/BackoffOptions.md)

Reconnection backoff tuning.

***

### closeHiddenAfterMs?

> `readonly` `optional` **closeHiddenAfterMs?**: `number` \| `null`

After this long hidden, a tab closes its connection and resumes when shown, missing nothing. It needs a point
to resume from: `initialEventId`, or an event received. Default: `5000` when the page was served over
HTTP/1.x, where browsers allow six connections per origin and each tab holds one; otherwise never.
`null` keeps the connection always.

***

### connectTimeoutMs?

> `readonly` `optional` **connectTimeoutMs?**: `number`

Time a connection attempt has to open before it is abandoned and retried. Default `30000`.

***

### endpointUrl

> `readonly` **endpointUrl**: `string`

URL of the SSE endpoint. Must resolve to `http:` or `https:`. Topics are appended as `topic` query parameters.

***

### eventSourceFactory?

> `readonly` `optional` **eventSourceFactory?**: (`url`, `init`) => `EventSource`

Custom `EventSource` constructor, for tests or polyfills.

#### Parameters

##### url

`string`

##### init

`EventSourceInit`

#### Returns

`EventSource`

***

### fetch?

> `readonly` `optional` **fetch?**: (`url`, `init`) => `Promise`\<`Response`\>

Used to learn why a connection was refused. Default: `fetch`, when no `eventSourceFactory` is given.

#### Parameters

##### url

`string`

##### init

`RequestInit`

#### Returns

`Promise`\<`Response`\>

***

### initialEventId?

> `readonly` `optional` **initialEventId?**: `string` \| `null`

Position of the stream when the server rendered the page, from `broker.cursor()`. The first connection
receives what was published since then. Anything that is not an event ID is ignored.

***

### maxRetries?

> `readonly` `optional` **maxRetries?**: `number`

Maximum consecutive reconnection attempts before closing for good. Default: unlimited.

***

### onError?

> `readonly` `optional` **onError?**: (`error`) => `void`

Called for non-fatal errors such as a failing patch. Exceptions it throws are contained.

#### Parameters

##### error

`unknown`

#### Returns

`void`

***

### recoveryJitterMs?

> `readonly` `optional` **recoveryJitterMs?**: `number`

Upper bound of the random wait before reloading after a resync, so that the pages of a restarted server do not reload at once. Default `1000`.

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

Skip HTML sanitization. **Unsafe** for untrusted HTML.

***

### withCredentials?

> `readonly` `optional` **withCredentials?**: `boolean`

Send cookies on cross-origin requests.
