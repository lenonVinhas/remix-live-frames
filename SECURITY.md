# Security Policy

## Supported versions

During `0.x` pre-release development, security fixes apply to the latest `0.2.x` release.

| Version | Supported |
| --- | --- |
| `0.2.x` | Yes |
| `< 0.2.0` | No |

## Known vulnerabilities

**`0.1.0` and `0.1.1`: cross-site scripting.** The client sanitizer could be bypassed with DOM clobbering and with mutation XSS, so untrusted HTML sent through `publishUnsafeHtml` could run script in the browsers of everyone subscribed. Content sent through `publishHtml` with `remix/html-template` is escaped on the server and is not affected. Fixed in `0.2.0`; there is no workaround other than not publishing untrusted HTML.

## Reporting a vulnerability

**Do not open public GitHub issues for security vulnerabilities** (XSS bypasses, SSE frame injection, authorization bypasses, or DoS bugs).

Report vulnerabilities privately through GitHub's **Private Vulnerability Reporting** (Security Advisories) on the repository, including:

- Affected version and entrypoint (`shared`, `server`, or `client`)
- Minimal reproduction or proof-of-concept payload
- Impact assessment (browser DOM execution, server memory exhaustion, cross-topic leak)

Maintainers will acknowledge receipt, assess severity, and coordinate a patched release before public disclosure.

## Security guarantees

See [`docs/security.md`](./docs/security.md) for the documented threat model, `publishHtml` vs. `publishUnsafeHtml`, `sanitizeFragmentHtml`, and `createLiveFramesHandler` authorization controls.
