# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Requires `deno` (lint/fmt; `brew bundle` on macOS) and yarn 1.

- `yarn test` — runs `deno lint`, then `deno fmt` (rewrites files in place, not a check), then `npx vitest` (watch mode locally).
- Single test: `npx vitest run src/router.test.ts -t "<name pattern>"`
- `yarn build` — `tsc` for `.d.ts` only, `esbuild` (via npx, not a devDep) bundles `src/index.ts` → `dist/index.js` as platform-neutral ES2020.
- `yarn bench` — `src/benchmark.ts` compares against find-my-way, itty-router, express.
- CI also runs README examples as doctests: `pip install byexample && byexample -l javascript README.md`. Keep README code blocks executable when editing them.

The `jest` block in `package.json` is stale; tests run on vitest.

## Architecture

Everything lives in `src/index.ts`. Router returns the matched callback; it never invokes it (except the `HTTPRouter`/`EventRouter` adapters).

Layers:
- `PathRouter` — the matching engine for one HTTP method.
- `MethodRouter` — `Map<method, PathRouter>` plus one sugar method per HTTP verb. `find()` prepends a leading `/` if missing and returns `{ params: {}, callback: undefined }` on miss.
- `HTTPRouter` (Node `req`/`res`, 404 on miss) and `EventRouter` (Fetch/Cloudflare Workers; strips origin, query string, and trailing `/`) are thin adapters over `MethodRouter`.

`PathRouter.on()` hand-parses the path into a single anchored regex with named groups:
- `:name` → `(?<name>.+)`; `*` → `splat0`, `splat1`…; `*name` → named group.
- `(...)` → `regex0`, `regex1`… unless it is already `(?<name>...)`. Unbalanced `(` is escaped as literal.
- Literal segments are regex-escaped.

Matching order in `find()`:
1. Static routes (no dynamic parts) — exact `Map` lookup.
2. Dynamic routes bucketed by prefix: the bucket key is the first `minPrefixLength` chars, where `minPrefixLength` is the shortest leading literal across all dynamic routes. Buckets are rebuilt on every `on()` call.
3. Within a bucket, routes are sorted by `minLength` descending (a rough complexity estimate) and skipped if the path is shorter; first regex hit wins.

Declaration order doesn't matter; precedence comes from the above. Changes to the parser or sorting affect the precedence rules documented in README.
