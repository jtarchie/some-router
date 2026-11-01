import b from "benny";
import { MethodRouter } from ".";
import Router, { HTTPMethod } from "find-my-way";
import { Router as IttyRouter } from "itty-router";

const routes = [
  { method: "GET", url: "/user" },
  { method: "GET", url: "/user/comments" },
  { method: "GET", url: "/user/avatar" },
  { method: "GET", url: "/user/lookup/username/:username" },
  { method: "GET", url: "/user/lookup/email/:address" },
  { method: "GET", url: "/event/:id" },
  { method: "GET", url: "/event/:id/comments" },
  { method: "POST", url: "/event/:id/comment" },
  { method: "GET", url: "/map/:location/events" },
  { method: "GET", url: "/status" },
  { method: "GET", url: "/very/deeply/nested/route/hello/there" },
  { method: "GET", url: "/static/*" },
];

function noop() {}

function createSomeRouter() {
  const router = new MethodRouter();
  routes.forEach((route) => router.on(route.method, route.url, noop));
  return router;
}

function createFindMyWay() {
  const router = Router();
  routes.forEach((route) =>
    router.on(route.method as HTTPMethod, route.url, noop)
  );
  return router;
}

function createIttyRouter() {
  const router = IttyRouter();
  // itty keeps scanning routes until a handler returns non-null
  routes.forEach((route) => router.all(route.url, () => true));
  return router;
}

const someRouter = createSomeRouter();
const findMyWay = createFindMyWay();
const itty = createIttyRouter();

const cases = {
  "short static": "/user",
  "static with some radix": "/user/comments",
  "dynamic route": "/user/lookup/username/john",
  "mixed static dynamic": "/event/abcd1234/comments",
  "long static": "/very/deeply/nested/route/hello/there",
  "wildcard": "/static/index.html",
};

// itty only routes Request objects; build them outside the timed loop
const requests = Object.fromEntries(
  Object.entries(cases).map((
    [name, path],
  ) => [name, new Request(`https://example.com${path}`)]),
);

async function main() {
  await b.suite(
    "setting routes",
    b.add("some-router", () => createSomeRouter()),
    b.add("find-my-way", () => createFindMyWay()),
    b.add("itty-router", () => createIttyRouter()),
    b.cycle(),
    b.complete(),
  );

  for (const [name, path] of Object.entries(cases)) {
    const request = requests[name];
    await b.suite(
      name,
      b.add("some-router", () => someRouter.find("GET", path)),
      b.add("find-my-way", () => findMyWay.find("GET", path)),
      b.add("itty-router", () => itty.fetch(request)),
      b.cycle(),
      b.complete(),
    );
  }
}

main();
