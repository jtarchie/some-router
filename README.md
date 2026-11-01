# some-router

A tiny, fast, framework-independent router for JavaScript. Give it a method and
a path; it hands back the matching handler and its params. It never calls the
handler for you, so it fits anywhere: Node's `http`, Cloudflare Workers, or your
own framework.

- **Fast.** Faster than [find-my-way](https://github.com/delvedor/find-my-way)
  (the router behind Fastify) on every benchmark below: about 1.2–1.3x on
  dynamic routes, 2–5x on static ones.
- **Small.** One file, zero dependencies.
- **Familiar.** Sinatra-style routes: `/users/:id`, `/static/*`, and regexes
  when you need them.

## Getting started

```bash
npm install @jtarchie/some-router
```

<!-- doctest setup: resolve the package name to the local build
```javascript
> const Module = require("module"); const resolve = Module._resolveFilename;
> Module._resolveFilename = (r, ...a) => resolve(r === "@jtarchie/some-router" ? process.cwd() + "/dist/index.js" : r, ...a); // byexample: +pass
```
-->

```javascript
> const { MethodRouter } = require("@jtarchie/some-router");
> const router = new MethodRouter();

> router.get("/users/:id", () => "show user");
> router.post("/users", () => "create user");

> const { callback, params } = router.find("GET", "/users/42");
> callback();
'show user'
> params;
{ id: '42' }
```

A miss returns `{ params: {}, callback: undefined }`:

```javascript
> router.find("DELETE", "/users/42").callback === undefined;
true
```

Every HTTP verb has a helper (`get`, `post`, `put`, `patch`, `delete`, …), or
use `router.on("GET", path, handler)`.

### With Node's `http` server

`HTTPRouter` reads the method and URL from the request, calls your handler with
`{ request, response, params }`, and replies `404` on a miss.

```javascript
const http = require("http");
const { HTTPRouter } = require("@jtarchie/some-router");

const router = new HTTPRouter();
router.get("/persons/:name", ({ params, response }) => {
  response.writeHead(200);
  response.end(`Hello, ${params.name}`);
});

http
  .createServer((request, response) => router.lookup(request, response))
  .listen(8000);
```

### With Cloudflare Workers (or any `fetch` handler)

`EventRouter` takes a fetch event (`{ request }`), ignores the origin, query
string and trailing slash, calls your handler with `{ event, params }`, and
returns a `404` response on a miss.

```javascript
import { EventRouter } from "@jtarchie/some-router";

const router = new EventRouter();
router.get("/persons/:name", ({ params }) => {
  return new Response(`Hello, ${params.name}`);
});

export default {
  fetch(request) {
    return router.handle({ request });
  },
};
```

## Routes

**Static:** exact match.

```javascript
> router.get("/about", () => "about");
> router.find("GET", "/about").callback();
'about'
```

**Params:** `:name` captures one or more characters, including `/`.

```javascript
> router.get("/persons/:id/children/:child_id", () => "child");
> router.find("GET", "/persons/1/children/100").params;
{ id: '1', child_id: '100' }
```

**Splats:** `*` captures as `splat0`, `splat1`, …; `*name` names it.

```javascript
> router.get("/static/*", () => "file");
> router.get("/docs/*page", () => "docs");
> router.find("GET", "/static/css/site.css").params;
{ splat0: 'css/site.css' }
> router.find("GET", "/docs/guide/intro").params;
{ page: 'guide/intro' }
```

**Regexes:** wrap a regex in `( )`. Unnamed groups are returned as `regex0`,
`regex1`, …; named groups keep their name. Escape backslashes (`"\\d"`), since
routes are JavaScript strings. Regexes are not validated, so if a route doesn't
match, check the regex first.

```javascript
> router.get("/orders/(\\d+)/items/(?<item>\\w+)", () => "item");
> router.find("GET", "/orders/7/items/abc").params;
{ regex0: '7', item: 'abc' }
```

### Precedence

Declaration order does not matter. When more than one route could match:

1. A static route always wins.

```javascript
> const r = new MethodRouter();
> r.get("/a", () => "static");
> r.get("/:anything", () => "dynamic");
> r.find("GET", "/a").callback();
'static'
```

2. Otherwise the more specific route wins. Specificity is measured by the
   route's minimum matching length: literal characters plus one per param.

```javascript
> r.get("/:first-:second", () => "two params");
> r.find("GET", "/x-y").params;
{ first: 'x', second: 'y' }
```

## Benchmarks

Six lookups against the same 12-route table, plus building that table. Higher is
better. Apple M4, Node 26.13, find-my-way 9.10.0, itty-router 5.0.24.

| Case                   | some-router | find-my-way | itty-router |
| ---------------------- | ----------: | ----------: | ----------: |
| setting routes         | **56.8K**/s |     18.1K/s |     50.5K/s |
| short static           | **51.5M**/s |     25.7M/s |     1.77M/s |
| static with some radix | **53.0M**/s |     10.7M/s |     1.48M/s |
| dynamic route          |  **8.6M**/s |      6.6M/s |     1.17M/s |
| mixed static dynamic   | **10.2M**/s |      8.2M/s |     0.94M/s |
| long static            | **44.6M**/s |      9.7M/s |     0.84M/s |
| wildcard               | **12.8M**/s |      9.8M/s |     0.80M/s |

itty-router routes `Request` objects, so its numbers include its `fetch`
handling; the `Request`s themselves are built outside the timed loop. Reproduce
with `yarn bench` (source: [`src/benchmark.ts`](src/benchmark.ts)).

Why it's fast:

- Static routes are a single `Map` lookup.
- Dynamic routes are bucketed by their first character and only tried if the
  path starts with the route's leading literal.
- Routes made of plain params and splats are matched with `startsWith` /
  `endsWith` / `slice`, with no regex; regex routes use unnamed groups, since
  named groups make every `exec` allocate a `groups` object.

## Development

Needs [`deno`](https://deno.land/) (lint and format) and yarn 1. On macOS:

```bash
brew bundle
yarn install
yarn test    # lint, format, vitest
yarn bench
```

The README examples run as tests in CI:

```bash
yarn build
pip install -r requirements.txt
byexample -l javascript -x-shebang 'javascript:%e node %a' README.md
```
