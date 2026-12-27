# Interface: LiveFrameBroker

Publishes HTML patches and serves them as SSE streams.

## Methods

### close()

> **close**(): `Promise`\<`void`\>

Closes every open stream and the pub/sub transport. Later publishes reject.

#### Returns

`Promise`\<`void`\>

***

### createResponse()

> **createResponse**(`request`, `options`): `Response`

Opens an SSE stream and wraps it in a `Response` with the correct headers. Uses `request.signal` for cleanup.

#### Parameters

##### request

`Request`

##### options

`Omit`\<[`StreamSubscribeOptions`](StreamSubscribeOptions.md), `"signal"`\>

#### Returns

`Response`

#### Throws

If `topics` is empty or a topic is invalid.

***

### createStream()

> **createStream**(`options`): `ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\>

Opens an SSE byte stream for the given topics.

#### Parameters

##### options

[`StreamSubscribeOptions`](StreamSubscribeOptions.md)

#### Returns

`ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\>

#### Throws

If `topics` is empty or a topic is invalid.

***

### publishHtml()

> **publishHtml**(`topic`, `target`, `content`, `options?`): `Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

Publishes escaped HTML. Pass content built with the `html` tag from `remix/html-template`, which escapes interpolated values.

#### Parameters

##### topic

`string`

##### target

`string`

##### content

`SafeHtml`

##### options?

[`PublishOptions`](PublishOptions.md)

#### Returns

`Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

#### Throws

If `topic` or `target` is invalid.

#### Throws

If the broker is closed.

***

### publishUnsafeHtml()

> **publishUnsafeHtml**(`topic`, `target`, `rawHtml`, `options?`): `Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

Publishes a raw HTML string without escaping.

**Security:** only use it with trusted or already-sanitized markup. The client sanitizer still runs by default, but it is a last line of defence.

#### Parameters

##### topic

`string`

##### target

`string`

##### rawHtml

`string`

##### options?

[`PublishOptions`](PublishOptions.md)

#### Returns

`Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

#### Throws

If `topic` or `target` is invalid.

#### Throws

If the broker is closed.
