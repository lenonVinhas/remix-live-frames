# Contributing to `remix-live-frames`

Contributions are welcome. Keep changes focused, strictly typed (`strict: true`), and covered by tests.

## Prerequisites

- Node.js `>= 24.3.0` (or compatible Remix 3 runtime)
- Playwright Chromium binary for E2E tests:

```sh
npx playwright install chromium
```

On macOS with Google Chrome installed, `playwright.config.ts` uses `channel: 'chrome'` automatically unless `PLAYWRIGHT_CHANNEL` is set.

## Local checks

Run all verification commands from `packages/remix-live-frames`:

```sh
npm run typecheck    # TypeScript check across src, test, and examples
npm run build        # Compile dist/ and rewrite .d.ts specifiers
npm test             # Server unit/integration tests + Chromium E2E tests
npm run test:server  # Server tests only
npm run test:e2e     # Chromium E2E tests only
npm run docs:check   # TSDoc coverage, relative links, and TS/TSX doc snippets
npm run pack:check   # Build + publint + @arethetypeswrong/cli (esm-only)
```

If you modify public TSDoc comments, regenerate the API markdown before committing:

```sh
npm run docs:api
```

## Coding and documentation conventions

- Zero heavy runtime dependencies: use Web Standards and `remix` peer modules only.
- Follow the documentation style rules in [`docs/STYLE.md`](./docs/STYLE.md) (English public docs, `let` in snippets, runnable examples under `examples/`).
- Do not introduce implicit global singletons; pass explicit dependencies and `AbortSignal`s.
- Record user-facing changes in [`CHANGELOG.md`](./CHANGELOG.md).
