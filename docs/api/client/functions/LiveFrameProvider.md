# Function: LiveFrameProvider()

> **LiveFrameProvider**(`handle`): () => `RemixNode`

Component that makes a [LiveFrameClient](../interfaces/LiveFrameClient.md) available to descendant `liveFrame()` mixins, so all regions share one `EventSource`.

## Parameters

### handle

`Handle`\<[`LiveFrameProviderProps`](../interfaces/LiveFrameProviderProps.md), [`LiveFrameClient`](../interfaces/LiveFrameClient.md)\>

## Returns

() => `RemixNode`
