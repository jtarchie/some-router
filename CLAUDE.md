# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## Commands

Requires `deno` (lint/fmt; `brew bundle` on macOS) and yarn 1.

- `yarn test` — runs `deno lint`, then `deno fmt` (rewrites files in place, not
  a check), then `npx vitest` (watch mode locally).
- Single test: `npx vitest run src/router.test.ts -t "<name pattern>"`
- `yarn build` — `tsc` for `.d.ts` only, `esbuild` (via npx, not a devDep)
  bundles `src/index.ts` → `dist/index.js` as platform-neutral ES2020.
- `yarn bench` — runs `src/benchmark.ts` via `tsx` (ts-node can't load
  TypeScript 7, which has no JS API); one benny suite per case, some-router vs
  find-my-way vs itty-router. The README benchmark table comes from this.
- CI also runs README examples as doctests (needs `yarn build` first):
  `byexample -l javascript -x-shebang 'javascript:%e node %a' README.md`. Only
  blocks with `>` prompts run; a hidden HTML-comment block maps
  `@jtarchie/some-router` to `dist/index.js`. The shebang override is needed
  because byexample invokes `nodejs`.

## Architecture

Everything lives in `src/index.ts`. Router returns the matched callback; it
never invokes it (except the `HTTPRouter`/`EventRouter` adapters).

Layers:

- `PathRouter` — the matching engine for one HTTP method.
- `MethodRouter` — `Map<method, PathRouter>` plus one sugar method per HTTP
  verb. `find()` prepends a leading `/` if missing and returns
  `{ params: {}, callback: undefined }` on miss.
- `HTTPRouter` (Node `req`/`res`, 404 on miss) and `EventRouter`
  (Fetch/Cloudflare Workers; strips origin, query string, and trailing `/`) are
  thin adapters over `MethodRouter`.

`PathRouter.on()` hand-parses the path into a single anchored regex with named
groups:

- `:name` → `(?<name>[\s\S]+)` (matches any char, incl. `/` and newlines); `*` →
  `splat0`, `splat1`…; `*name` → named group.
- `(...)` → `regex0`, `regex1`… unless it is already `(?<name>...)`. Unbalanced
  `(` is escaped as literal.
- Literal segments are regex-escaped.

Matching order in `find()`:

1. Static routes (no dynamic parts) — exact `Map` lookup.
2. Dynamic routes bucketed by `path.charCodeAt(1)` (array index); routes whose
   leading literal is shorter than 2 chars live in every bucket (and
   `fallback`). Sorting/bucketing is deferred to `compile()`, run lazily by the
   first `find()` after any `on()`.
3. Within a bucket, routes are sorted by `minLength` descending (a rough
   complexity estimate) and skipped if the path is shorter or doesn't start with
   the route's leading literal; first hit wins.

Regexes are compiled with plain (unnamed) groups and params built from
`names`/`indexes` — V8's `exec` on named-group regexes is ~30% slower because it
materializes `.groups`. Routes with nested user named groups, duplicate/invalid
names, or `__proto__` fall back to the named-group regex and `.groups`.

Routes with only params/splats (no user regex) skip the regex entirely:
`matchLiterals()` walks the literals between captures with
`startsWith`/`endsWith`, backtracking right-to-left to reproduce greedy regex
results. Keep it equivalent to the regex when touching either.

Declaration order doesn't matter; precedence comes from the above. Changes to
the parser or sorting affect the precedence rules documented in README.
