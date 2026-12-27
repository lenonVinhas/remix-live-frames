# Interface: PubSubContractOptions

Options of [pubSubContract](../functions/pubSubContract.md).

## Properties

### historyPerTopic?

> `readonly` `optional` **historyPerTopic?**: `number`

Patches per topic the adapter under test keeps for replay, if it bounds them by count.

***

### timeoutMs?

> `readonly` `optional` **timeoutMs?**: `number`

How long a delivery may take, in milliseconds. Default `2000`.
