# Custom `LiveFramePubSub` Adapter Example

Shows how to implement [`LiveFramePubSub`](../../docs/api/server/interfaces/LiveFramePubSub.md) over a shared external transport (modeled here with a shared `EventTarget` bus + bounded log) so separate `LiveFrameBroker` instances can fan out patches across processes.

## Run tests

```sh
npm test -- examples/custom-pubsub/custom-pubsub.test.ts
```
