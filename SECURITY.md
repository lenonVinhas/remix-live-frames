# Security Policy

## Supported versions

During `0.x` pre-release development, security fixes apply to the latest `0.1.x` release.

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |
| `< 0.1.0` | No |

## Reporting a vulnerability

**Do not open public GitHub issues for security vulnerabilities** (XSS bypasses, SSE frame injection, authorization bypasses, or DoS bugs).

Report vulnerabilities privately through GitHub's **Private Vulnerability Reporting** (Security Advisories) on the repository once hosted, including:

- Affected version and entrypoint (`shared`, `server`, or `client`)
- Minimal reproduction or proof-of-concept payload
- Impact assessment (browser DOM execution, server memory exhaustion, cross-topic leak)

Maintainers will acknowledge receipt, assess severity, and coordinate a patched release before public disclosure.

## Security guarantees

See [`docs/security.md`](./docs/security.md) for the documented threat model, `publishHtml` vs. `publishUnsafeHtml`, `sanitizeFragmentHtml`, and `createLiveFramesHandler` authorization controls.
