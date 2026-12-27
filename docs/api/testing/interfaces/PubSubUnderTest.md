# Interface: PubSubUnderTest

What a [pubSubContract](../functions/pubSubContract.md) factory returns: a fresh transport, with nothing published yet.

## Properties

### close?

> `readonly` `optional` **close?**: () => `void` \| `Promise`\<`void`\>

Releases everything the factory created.

#### Returns

`void` \| `Promise`\<`void`\>

***

### interrupt?

> `readonly` `optional` **interrupt?**: () => `void` \| `Promise`\<`void`\>

Breaks the connection to the transport and lets it come back.

#### Returns

`void` \| `Promise`\<`void`\>

***

### peer?

> `readonly` `optional` **peer?**: [`LiveFramePubSub`](../../server/interfaces/LiveFramePubSub.md)

A second instance on the same transport, as another application server would have.

***

### pubSub

> `readonly` **pubSub**: [`LiveFramePubSub`](../../server/interfaces/LiveFramePubSub.md)

The adapter.
