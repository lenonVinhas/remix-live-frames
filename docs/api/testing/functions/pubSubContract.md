# Function: pubSubContract()

> **pubSubContract**(`create`, `options?`): [`PubSubContractCase`](../interfaces/PubSubContractCase.md)[]

Returns the checks an adapter must pass.

## Parameters

### create

() => [`PubSubUnderTest`](../interfaces/PubSubUnderTest.md) \| `Promise`\<[`PubSubUnderTest`](../interfaces/PubSubUnderTest.md)\>

### options?

[`PubSubContractOptions`](../interfaces/PubSubContractOptions.md) = `{}`

## Returns

[`PubSubContractCase`](../interfaces/PubSubContractCase.md)[]

## Example

```ts
for (let { name, run } of pubSubContract(async () => ({ pubSub: createMemoryPubSub() }))) it(name, run)
```
