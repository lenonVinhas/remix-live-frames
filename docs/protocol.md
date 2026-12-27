# Wire Protocol

`remix-live-frames` uses standard `text/event-stream` over HTTP/1.1 or HTTP/2. All protocol constants and parsers live in [`remix-live-frames/shared`](./api/shared/README.md).

## HTTP transport

- **Endpoint**: any GET route wired to [`createLiveFramesHandler`](./api/server/functions/createLiveFramesHandler.md) (commonly `/_live/frames`).
- **Query parameters**:
  - `topic` (`LIVE_FRAME_QUERY_TOPIC`): repeatable (`?topic=chat&topic=alerts`). Missing or empty topics return `400`; topics over the limit are left out and named in `live-frame:rejected`.
  - `lastEventId` (`LIVE_FRAME_QUERY_LAST_EVENT_ID`): optional resume fallback sent during programmatic reconnection when `EventSource` cannot set a custom HTTP header.
  - `skipReplay` (`LIVE_FRAME_QUERY_SKIP_REPLAY`): repeatable. Names a topic just subscribed to, which gets no history. Ignored when the `Last-Event-ID` header is present, because that is a retry of a connection that was already live.
- **Request headers**:
  - `Last-Event-ID` (`LIVE_FRAME_HEADER_LAST_EVENT_ID`): takes precedence over `?lastEventId=` when non-empty after `.trim()`.
- **Response headers**:
  - `Content-Type: text/event-stream; charset=utf-8`
  - `Cache-Control: no-cache, no-transform`
  - `X-Accel-Buffering: no` (disables response buffering in Nginx-compatible proxies)

## Stream frames

```mermaid
sequenceDiagram
  participant C as Browser EventSource
  participant S as LiveFramesHandler / Broker
  C->>S: GET /_live/frames?topic=chat (Last-Event-ID?)
  S-->>C: 200 text/event-stream
  S-->>C: retry: 3000
  S-->>C: id (new connection) / event: live-frame:hello
  alt Last-Event-ID within history
    S-->>C: id: e1-2 / event: live-frame:patch / data: {...}
  else Last-Event-ID expired or epoch mismatch
    S-->>C: id: e2-1 / event: live-frame:resync / data: {"topic":"chat","reason":"history_expired"}
  end
  loop Every heartbeatIntervalMs (default 8000ms)
    S-->>C: event: live-frame:heartbeat
  end
```

### 1. Initial retry directive

Sent immediately when the stream opens if `retryMs` is configured (default `3000`). The broker draws each stream's value between `retryMs` and `(1 + retryJitterRatio)` times it:

```text
retry: 3000

```

### 2. Hello event (`live-frame:hello`)

The first event of a broker stream. On a connection without a resume point, it carries one as its `id` when the transport has `currentEventId()`, so that a drop before the first patch loses nothing:

```text
id: 9f8e7d6c-4
event: live-frame:hello
data: {"protocol":1,"heartbeatMs":8000}

```

A client that speaks another `protocol` closes the connection, dispatches `incompatible` on `client.events` and reports an error: the page is older or newer than the server and should be reloaded.

### Rejected event (`live-frame:rejected`)

Sent after the hello when more topics were asked for than the handler serves:

```text
event: live-frame:rejected
data: {"topics":["extra"],"reason":"too_many_topics","limit":32}

```

### Heartbeat event (`live-frame:heartbeat`)

Sent every `heartbeatIntervalMs` (default `8000`; `0` or `null` disables it) to keep connections alive through proxies. It is an event, not a comment, so that page code can tell a quiet stream from a dead one. It has no `id`. (`createSseStream` used on its own still sends a comment unless given `heartbeatEvent`.)

```text
event: live-frame:heartbeat
data: 1735171200000

```

### 3. Patch event (`live-frame:patch`)

```text
id: 1a2b3c4d-42
event: live-frame:patch
data: {"topic":"chat","target":"messages","mode":"append","html":"<li>Hello</li>","timestamp":1735171200000}

```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | `<epoch>-<seq>` where `<seq>` is a non-negative safe integer |
| `topic` | `string` | Target channel (`1–128` chars) |
| `target` | `string` | Target frame or element (`1–128` chars) |
| `mode` | `'replace' \| 'append' \| 'prepend'` | DOM patch strategy |
| `html` | `string` | Serialized HTML fragment |
| `timestamp` | `number` | Non-negative finite epoch milliseconds |
| `rendered` | `true` (optional) | Set by `publishRendered`, on `replace` only: the client applies it to a frame without sanitizing |

### 4. Resync event (`live-frame:resync`)

Emitted when `Last-Event-ID` cannot be replayed because the event expired from the bounded history (`history_expired`) or belongs to a different broker epoch (`epoch_mismatch`), and on open streams when the PubSub transport reports lost messages (`transport_gap`):

```text
id: 9f8e7d6c-0
event: live-frame:resync
data: {"topic":"chat","reason":"history_expired"}

```

On receipt, `LiveFrameClient` handles each subscription matching `topic` (or `*` for all topics): it calls its `onResync`, or else reloads the `<Frame>` around it.

### 5. Cursor event (`live-frame:cursor`)

Moves the resume point past history that was skipped for a new topic. It changes nothing on the page.

```text
id: 1a2b3c4d-42
event: live-frame:cursor
data: {}

```

## Security invariants on the wire

- `formatSseEvent` strips `\r` and `\n` from `id` and `event` so untrusted values cannot inject synthetic SSE frames.
- Multi-line `data` strings are split on line breaks and each line is prefixed with `data: `.
- `parsePatchPayload` and `parseResyncPayload` return `null` on invalid JSON or schema violations; malformed frames are ignored by the client.

## Guarantee → test

| Guarantee | Verified in |
| --- | --- |
| SSE framing, multi-line `data:`, and CR/LF frame-injection sanitization | [`test/server/sse.test.ts`](../test/server/sse.test.ts) |
| `parseEventId`, `parsePatchPayload`, `parseResyncPayload` strict validation | [`test/shared/protocol.test.ts`](../test/shared/protocol.test.ts) |
| `Last-Event-ID` header precedence and whitespace fallback to `?lastEventId=` | [`test/server/middleware.test.ts`](../test/server/middleware.test.ts) |
| Response headers (`Content-Type`, `Cache-Control`, `X-Accel-Buffering`) | [`test/server/broker.test.ts`](../test/server/broker.test.ts) |
