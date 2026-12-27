# Interface: PubSubContractCase

One check.

## Properties

### name

> `readonly` **name**: `string`

What it verifies.

***

### run

> `readonly` **run**: () => `Promise`\<`void`\>

Rejects if the adapter does not conform. Parts that need an optional feature the adapter lacks pass.

#### Returns

`Promise`\<`void`\>
