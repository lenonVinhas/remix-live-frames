# Type Alias: LiveFrameResyncReason

> **LiveFrameResyncReason** = `"history_expired"` \| `"epoch_mismatch"` \| `"transport_gap"`

Why a client must resynchronize: the requested `Last-Event-ID` fell out of the bounded history (`history_expired`) or belongs to a previous broker epoch (`epoch_mismatch`).
