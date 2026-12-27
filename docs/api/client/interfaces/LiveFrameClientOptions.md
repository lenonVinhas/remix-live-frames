# Interface: LiveFrameClientOptions

Options for [createLiveFrameClient](../functions/createLiveFrameClient.md).

## Properties

### backoff?

> `readonly` `optional` **backoff?**: [`BackoffOptions`](../../shared/interfaces/BackoffOptions.md)

Reconnection backoff tuning.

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
