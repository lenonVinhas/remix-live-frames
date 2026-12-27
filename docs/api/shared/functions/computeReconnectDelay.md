# Function: computeReconnectDelay()

> **computeReconnectDelay**(`attempt`, `options?`): `number`

Computes the delay in milliseconds before reconnection attempt `attempt`.

The delay grows as `baseDelayMs * factor^attempt`, is capped at `maxDelayMs`, and is then randomized by `jitterRatio`. The result is always a finite integer `>= 0`.

## Parameters

### attempt

`number`

Zero-based retry attempt. Negative or non-finite values are treated as `0`.

### options?

[`BackoffOptions`](../interfaces/BackoffOptions.md)

Backoff tuning; see [BackoffOptions](../interfaces/BackoffOptions.md).

## Returns

`number`

The delay in milliseconds.

## Example

```ts
computeReconnectDelay(3, { baseDelayMs: 500, jitterRatio: 0 }) // 4000
```
