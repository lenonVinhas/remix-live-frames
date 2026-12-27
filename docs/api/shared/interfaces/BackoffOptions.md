# Interface: BackoffOptions

Exponential backoff with jitter used for client reconnection. Non-finite values fall back to the defaults.

## Properties

### baseDelayMs?

> `readonly` `optional` **baseDelayMs?**: `number`

Delay before the first retry. Default `1000`. `0` disables the delay.

***

### factor?

> `readonly` `optional` **factor?**: `number`

Growth factor per attempt (minimum `1`). Default `2`.

***

### jitterRatio?

> `readonly` `optional` **jitterRatio?**: `number`

Fraction of the delay randomized, from `0` (none) to `1`. Default `0.3`.

***

### maxDelayMs?

> `readonly` `optional` **maxDelayMs?**: `number`

Upper bound for the delay. Default `30000`.

***

### random?

> `readonly` `optional` **random?**: () => `number`

Random source returning a value in `[0, 1]`. Inject a deterministic function in tests. Default `Math.random`.

#### Returns

`number`
