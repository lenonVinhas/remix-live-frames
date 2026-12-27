# Wire Protocol

`remix-live-frames` uses standard `text/event-stream` over HTTP/1.1 or HTTP/2. All protocol constants and parsers live in [`remix-live-frames/shared`](./api/shared/README.md).

## HTTP transport

- **Endpoint**: any GET route wired to [`createLiveFramesHandler`](./api/server/functions/createLiveFramesHandler.md) (commonly `/_live/frames`).
- **Query parameters**:
  - `topic` (`LIVE_FRAME_QUERY_TOPIC`): repeatable (`?topic=chat&topic=alerts`). Missing or empty topics return `400`.
  - `lastEventId` (`LIVE_FRAME_QUERY_LAST_EVENT_ID`): optional resume fallback sent during programmatic reconnection when `EventSource` cannot set a custom HTTP header.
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
  alt Last-Event-ID within history
    S-->>C: id: e1-2 / event: live-frame:patch / data: {...}
  else Last-Event-ID expired or epoch mismatch
    S-->>C: id: e2-1 / event: live-frame:resync / data: {"topic":"chat","reason":"history_expired"}
  end
  loop Every heartbeatIntervalMs (default 15000ms)
    S-->>C: : heartbeat 1735171200000
  end
```

### 1. Initial retry directive

Sent immediately when the stream opens if `retryMs` is configured (default `3000`):

```text
retry: 3000

```

### 2. Heartbeat comment

Sent every `heartbeatIntervalMs` (default `15000`; `0` or `null` disables it) to keep connections alive through proxies and detect half-open sockets:

```text
: heartbeat 1735171200000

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

### 4. Resync event (`live-frame:resync`)

Emitted when `Last-Event-ID` cannot be replayed because the event expired from the bounded history (`history_expired`) or belongs to a different broker epoch (`epoch_mismatch`):

```text
id: 9f8e7d6c-0
event: live-frame:resync
data: {"topic":"chat","reason":"history_expired"}

```

On receipt, `LiveFrameClient` calls `frame.reload()` on subscribed `<FrameHandle>`s matching `topic` (or `*` for all topics) and invokes `onResync` callbacks.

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
