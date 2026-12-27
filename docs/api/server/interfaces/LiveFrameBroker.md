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
At a connection limit it answers `429` (per key) or `503` (total) with `Retry-After`.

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

#### Throws

If a connection limit is reached.

***

### cursor()

> **cursor**(): `Promise`\<`string` \| `null`\>

The position of the stream right now. Put it in the page and pass it to the client as `initialEventId`,
so that the first connection receives what was published while the page was loading.

Call it **before** reading the data you render: a change in between is then sent twice instead of lost.

#### Returns

`Promise`\<`string` \| `null`\>

`null` if the transport cannot replay.

***

### disconnect()

> **disconnect**(`key`): `Promise`\<`void`\>

Ends every stream opened with this `key`, on all instances sharing the transport. The browser reconnects, so
`authorize` must already refuse what was revoked.

#### Parameters

##### key

`string`

#### Returns

`Promise`\<`void`\>

***

### getConnectionCount()

> **getConnectionCount**(): `number`

Streams open on this instance, for a metrics gauge.

#### Returns

`number`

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

### publishRendered()

> **publishRendered**(`topic`, `target`, `renderedHtml`): `Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

Publishes what the server's renderer produced, to replace a `<Frame>` with, so that its `clientEntry`
components hydrate. Render it as you render the route of a frame.

**Security:** the client applies it without sanitizing, and it tells the browser which modules to load.
Never pass a string that a user wrote or that you assembled by hand.

Only subscriptions with a frame handle (`connectLiveFrame`, or `subscribe({ frame })`) apply it this way;
anywhere else it is sanitized like any other HTML.

#### Parameters

##### topic

`string`

##### target

`string`

##### renderedHtml

`string`

#### Returns

`Promise`\<[`LiveFramePatch`](../../shared/interfaces/LiveFramePatch.md)\>

#### Throws

If `topic` or `target` is invalid, or the HTML is larger than `maxPatchBytes`.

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
