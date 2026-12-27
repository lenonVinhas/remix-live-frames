# Going to production

What to settle before real users depend on live updates.

## One server or more

[`createMemoryPubSub`](./api/server/functions/createMemoryPubSub.md) lives in one process. With two instances behind a load balancer, a publish reaches only the pages connected to the instance that made it. Use a shared transport: see [PubSub adapters](./pubsub-adapters.md), and verify yours with `pubSubContract`. A shared transport should implement `onGap()`, so that pages refresh after it loses its connection.

## Platforms without a long-lived process

A stream is a request that stays open for as long as the page. Functions that are billed per request and cut after a time limit are a poor fit: every cut is a reconnection, and memory is not shared between invocations. Run on a server or container. On Cloudflare Workers, route publishes and streams to one Durable Object, or use an external transport.

## HTTP/2

Serve the application over HTTP/2 or HTTP/3. Over HTTP/1.1 a browser opens at most six connections per origin, and each open tab holds one for its stream: with six, the next request waits, page loads included.

To soften this, a client on an HTTP/1.x page lets its connection go after its tab has been hidden for 5 seconds, and resumes when it is shown. Nothing is lost, but a hidden tab receives nothing, so a title badge or a sound waits too. `closeHiddenAfterMs` changes the delay, applies it over any protocol, or disables it with `null`. It does not help with six windows visible at once.

## Reverse proxies and load balancers

The stream is sent with `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`. Check also that:

- **Buffering is off** for the stream path (nginx: `proxy_buffering off` if it ignores the header).
- **Compression does not hold the stream**: exclude `text/event-stream`, or make it flush each event.
- **Idle timeouts exceed the heartbeat** (default 8 seconds). nginx `proxy_read_timeout` and cloud load balancers default to about a minute, which is enough.
- **Connection limits** allow one open connection per open tab.

## Who may listen and publish

A topic name is not a secret. Without `authorize`, anyone who guesses it receives it.

```ts
import { createLiveFrameBroker, createLiveFramesHandler } from 'remix-live-frames/server'
import type { RequestContext } from 'remix/router'

declare let userOf: (context: RequestContext) => Promise<string | undefined>
declare let mayRead: (user: string, topic: string) => Promise<boolean>

export const broker = createLiveFrameBroker()

export const stream = createLiveFramesHandler(broker, {
  // Enables the per-user limit and `broker.disconnect(user)`.
  connectionKey: (context) => userOf(context),
  async authorize(context, topics) {
    let user = await userOf(context)
    if (!user) return new Response('Unauthorized', { status: 401 })
    let allowed = await Promise.all(topics.map((topic) => mayRead(user, topic)))
    return allowed.every(Boolean)
  },
})
```

Access is checked when a stream opens. When a user signs out or loses a permission, call `broker.disconnect(user)`: the page tries again, `authorize` refuses it, and it stops. Protect the routes that publish as you protect any other write. See [Security](./security.md).

## Deploys

A restart cuts every stream. Clients reconnect on their own, spread over time, and a page that may have missed something reloads its frames. With `createMemoryPubSub` that is every page with a frame, so expect a burst of frame requests after a deploy. `publishHtml` after a restart reaches only the pages that have reconnected.

Close the broker when the process is told to stop. Open streams otherwise keep the server from finishing until its shutdown timeout:

```ts
import type { LiveFrameBroker } from 'remix-live-frames/server'

declare let broker: LiveFrameBroker
declare let server: { stop(): Promise<void> }

export async function shutdown(): Promise<void> {
  // Stop accepting first, so that nobody reconnects to this process.
  let stopped = server.stop()
  await broker.close()
  await stopped
}
```

Pages left open across a deploy keep running the old code. If the new version speaks a different protocol, the client stops and emits `incompatible`: offer a reload.

## Limits and monitoring

Defaults bound connections, patch size and history: see [Server limits](./resilience.md#server-limits). Size `maxConnections` to the memory of your instance.

The broker's `onEvent` reports connections, disconnections with their reason, and errors; `getConnectionCount()` gives the current number. Watch for `slow-consumer` disconnections and for errors from your transport.

## Accessibility

- Give a region whose changes matter `aria-live="polite"`, or `role="log"` for a feed that only appends. Do not mark large regions that are replaced whole: a screen reader would read all of it.
- Show that the page stopped being live with [`liveStatus()`](./resilience.md#showing-that-the-page-is-not-live), in words, not by color alone.
- Do not put inputs inside a region that gets replaced: what was typed and the focus are lost. Under Trusted Types, a recovery reloads the whole page: see [Security](./security.md#content-security-policy-and-trusted-types).
- Content that moves or updates often should be something the user can pause.

## Checklist

- [ ] HTTP/2 or HTTP/3 in front of the application
- [ ] Proxy does not buffer or compress-and-hold the stream
- [ ] `authorize` on the stream, and `broker.disconnect()` on sign-out
- [ ] Shared transport if there is more than one instance
- [ ] `cursor()` passed as `initialEventId`
- [ ] Regions that replay can miss are inside a `<Frame>`, or have `onResync`
- [ ] `broker.close()` on shutdown
- [ ] `onEvent` connected to your logs
