# Interface: LiveFrameBrokerOptions

Options for [createLiveFrameBroker](../functions/createLiveFrameBroker.md).

## Properties

### defaultHeartbeatMs?

> `readonly` `optional` **defaultHeartbeatMs?**: `number` \| `null`

Heartbeat interval for streams that do not set one. Default `15000`; `null` or `0` disables it.

***

### defaultRetryMs?

> `readonly` `optional` **defaultRetryMs?**: `number` \| `null`

`retry:` hint for streams that do not set one. Default `3000`; `null` omits it.

***

### now?

> `readonly` `optional` **now?**: () => `number`

Clock in milliseconds. Default `Date.now`.

#### Returns

`number`

***

### pubSub?

> `readonly` `optional` **pubSub?**: [`LiveFramePubSub`](LiveFramePubSub.md)

Transport used to publish and subscribe. Default: a new in-memory instance.
