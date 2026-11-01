class PathRoute {
  constructor(
    public callback: Function,
    public minLength: number,
    public prefix: string,
    public regex: RegExp,
    // capture names/indexes when regex has no named groups; else use .groups
    public names: Array<string> | undefined,
    public indexes: Array<number>,
    // set when every capture is a param/splat: literals around the captures, matched
    // by matchLiterals() instead of the regex
    public literals: Array<string> | undefined,
  ) {}
}

// capture end positions from the last matchLiterals() call
const ends: Array<number> = [];

// same result as /^L0([\s\S]+)L1([\s\S]+)...Ln$/ (greedy, backtracking)
// without exec()
function matchLiterals(
  path: string,
  literals: Array<string>,
  k: number,
  pos: number,
): boolean {
  const next = literals[k + 1];
  if (k + 2 === literals.length) {
    const end = path.length - next.length;
    if (end <= pos || !path.endsWith(next)) return false;
    ends[k] = end;
    return true;
  }

  for (let end = path.length - next.length; end > pos; end--) {
    if (
      path.startsWith(next, end) &&
      matchLiterals(path, literals, k + 1, end + next.length)
    ) {
      ends[k] = end;
      return true;
    }
  }
  return false;
}

// number of capturing groups in a regex source
const countGroups = (source: string) =>
  new RegExp(source + "|").exec("")!.length - 1;
const namedGroup = /\(\?<(?![=!])/;

type mapStaticMatchers = Map<string, PathRoute>;

interface ResultRoute {
  params: { [key: string]: string };
  callback: Function | undefined;
}

class PathRouter {
  routes: Array<PathRoute> = [];
  // routes bucketed by path.charCodeAt(1); `fallback` for unknown chars
  byChar: Array<Array<PathRoute> | undefined> = [];
  fallback: Array<PathRoute> = [];
  dirty = false;
  staticMatchers: mapStaticMatchers = new Map();

  on(path: string, callback: Function) {
    const parts = [];
    const plain = [];
    const names: Array<string> = [];
    const indexes: Array<number> = [];
    const literals = [""];
    let simple = true;
    let groupCount = 0;
    let useGroups = false;
    let prefix: string | undefined;
    let splatCount = 0;
    let regexCount = 0;
    let minLength = 0;
    let isStatic = true;

    const capture = (name: string, source: string) => {
      parts.push(`(?<${name}>${source})`);
      plain.push(`(${source})`);
      names.push(name);
      indexes.push(++groupCount);
      groupCount += countGroups(source);
      useGroups ||= namedGroup.test(source);
    };

    for (let i = 0; i < path.length;) {
      let startingPos = i;
      for (; i < path.length && !/[:*(]/.test(path[i]); i++);
      if (startingPos < i) {
        const literal = path.slice(startingPos, i);
        const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        parts.push(escaped);
        plain.push(escaped);
        minLength += i - startingPos;
        prefix ??= literal;
        literals[literals.length - 1] = literal;
      }
      prefix ??= "";

      switch (path[i]) {
        case ":": {
          startingPos = ++i;
          for (; i < path.length && /\w/.test(path[i]); i++);
          capture(path.slice(startingPos, i), "[\\s\\S]+");
          literals.push("");
          minLength++;
          isStatic = false;
          break;
        }
        case "*": {
          startingPos = ++i;
          for (; i < path.length && /\w/.test(path[i]); i++);
          if (startingPos < i) {
            capture(path.slice(startingPos, i), "[\\s\\S]+");
          } else {
            capture(`splat${splatCount}`, "[\\s\\S]+");
            splatCount++;
          }
          literals.push("");
          minLength++;
          isStatic = false;
          break;
        }
        case "(": {
          startingPos = i++;
          let count = 1;
          for (; 0 < count && i < path.length; i++) {
            switch (path[i]) {
              case "(": {
                count++;
                break;
              }
              case ")": {
                count--;
                break;
              }
            }
          }

          if (count === 0) {
            const source = path.slice(startingPos, i);
            simple = false;
            const named = /^\(\?<([^=!][^>]*)>/.exec(source);
            if (named) {
              capture(named[1], source.slice(named[0].length, -1));
            } else if (source.startsWith("(?<")) {
              parts.push(source);
              plain.push(source);
              groupCount += countGroups(source);
            } else {
              capture(`regex${regexCount}`, source);
              regexCount++;
            }

            minLength++; // take a guess
            isStatic = false;
          } else {
            simple = false;
            parts.push("\\(");
            plain.push("\\(");
          }
          break;
        }
      }
    }

    // duplicate/invalid names must throw like the named-group regex always
    // did; `__proto__` can't be assigned onto a plain {} params object
    useGroups ||= new Set(names).size !== names.length ||
      names.some((n) => !/^[A-Za-z_$][\w$]*$/.test(n) || n === "__proto__");
    const route = new PathRoute(
      callback,
      minLength,
      prefix ?? "",
      new RegExp(`^${(useGroups ? parts : plain).join("")}$`),
      useGroups ? undefined : names,
      indexes,
      simple && !useGroups ? literals : undefined,
    );

    if (isStatic) {
      this.staticMatchers.set(path, route);
      return;
    }

    this.routes.push(route);
    this.dirty = true;
  }

  // deferred to first find() so on() stays O(1)
  compile() {
    this.dirty = false;
    this.routes.sort((a, b) => b.minLength - a.minLength);
    this.fallback = this.routes.filter((r) => r.prefix.length < 2);
    this.byChar = [];
    for (const route of this.routes) {
      if (route.prefix.length < 2) continue;
      const code = route.prefix.charCodeAt(1);
      this.byChar[code] ??= this.routes.filter((r) =>
        r.prefix.length < 2 || r.prefix.charCodeAt(1) === code
      );
    }
  }

  find(path: string): ResultRoute | undefined {
    const matched = this.staticMatchers.get(path);
    if (matched) {
      return {
        callback: matched.callback,
        params: {},
      };
    }

    if (this.dirty) this.compile();
    const matchers = this.byChar[path.charCodeAt(1)] || this.fallback;
    for (let i = 0; i < matchers.length; i++) {
      const matcher = matchers[i];
      if (
        path.length < matcher.minLength || !path.startsWith(matcher.prefix)
      ) continue;

      const literals = matcher.literals;
      if (literals) {
        if (!matchLiterals(path, literals, 0, literals[0].length)) continue;
        const names = matcher.names!;
        const params: { [key: string]: string } = {};
        let start = literals[0].length;
        for (let j = 0; j < names.length; j++) {
          params[names[j]] = path.slice(start, ends[j]);
          start = ends[j] + literals[j + 1].length;
        }
        return { params, callback: matcher.callback };
      }

      const matches = matcher.regex.exec(path);
      if (matches) {
        const names = matcher.names;
        if (!names) {
          return { params: matches.groups || {}, callback: matcher.callback };
        }
        const params: { [key: string]: string } = {};
        for (let j = 0; j < names.length; j++) {
          params[names[j]] = matches[matcher.indexes[j]];
        }
        return { params, callback: matcher.callback };
      }
    }
  }
}

type mapPathRouter = Map<string, PathRouter>;

class MethodRouter {
  routes: mapPathRouter = new Map();

  on(method: string, path: string, callback: Function) {
    const route = this.routes.get(method) || new PathRouter();
    route.on(path, callback);
    this.routes.set(method, route);
  }

  find(method: string, path: string): ResultRoute {
    const pathRouter = this.routes.get(method);
    if (pathRouter) {
      if (path.charCodeAt(0) !== 47) {
        path = "/" + path;
      }
      const result = pathRouter.find(path);
      if (result) {
        return result;
      }
    }

    return { params: {}, callback: undefined };
  }

  acl(path: string, callback: Function) {
    this.on("ACL", path, callback);
  }
  bind(path: string, callback: Function) {
    this.on("BIND", path, callback);
  }
  checkout(path: string, callback: Function) {
    this.on("CHECKOUT", path, callback);
  }
  connect(path: string, callback: Function) {
    this.on("CONNECT", path, callback);
  }
  copy(path: string, callback: Function) {
    this.on("COPY", path, callback);
  }
  delete(path: string, callback: Function) {
    this.on("DELETE", path, callback);
  }
  get(path: string, callback: Function) {
    this.on("GET", path, callback);
  }
  head(path: string, callback: Function) {
    this.on("HEAD", path, callback);
  }
  link(path: string, callback: Function) {
    this.on("LINK", path, callback);
  }
  lock(path: string, callback: Function) {
    this.on("LOCK", path, callback);
  }
  msearch(path: string, callback: Function) {
    this.on("M-SEARCH", path, callback);
  }
  merge(path: string, callback: Function) {
    this.on("MERGE", path, callback);
  }
  mkactivity(path: string, callback: Function) {
    this.on("MKACTIVITY", path, callback);
  }
  mkcalendar(path: string, callback: Function) {
    this.on("MKCALENDAR", path, callback);
  }
  mkcol(path: string, callback: Function) {
    this.on("MKCOL", path, callback);
  }
  move(path: string, callback: Function) {
    this.on("MOVE", path, callback);
  }
  notify(path: string, callback: Function) {
    this.on("NOTIFY", path, callback);
  }
  options(path: string, callback: Function) {
    this.on("OPTIONS", path, callback);
  }
  patch(path: string, callback: Function) {
    this.on("PATCH", path, callback);
  }
  post(path: string, callback: Function) {
    this.on("POST", path, callback);
  }
  pri(path: string, callback: Function) {
    this.on("PRI", path, callback);
  }
  propfind(path: string, callback: Function) {
    this.on("PROPFIND", path, callback);
  }
  proppatch(path: string, callback: Function) {
    this.on("PROPPATCH", path, callback);
  }
  purge(path: string, callback: Function) {
    this.on("PURGE", path, callback);
  }
  put(path: string, callback: Function) {
    this.on("PUT", path, callback);
  }
  query(path: string, callback: Function) {
    this.on("QUERY", path, callback);
  }
  rebind(path: string, callback: Function) {
    this.on("REBIND", path, callback);
  }
  report(path: string, callback: Function) {
    this.on("REPORT", path, callback);
  }
  search(path: string, callback: Function) {
    this.on("SEARCH", path, callback);
  }
  source(path: string, callback: Function) {
    this.on("SOURCE", path, callback);
  }
  subscribe(path: string, callback: Function) {
    this.on("SUBSCRIBE", path, callback);
  }
  trace(path: string, callback: Function) {
    this.on("TRACE", path, callback);
  }
  unbind(path: string, callback: Function) {
    this.on("UNBIND", path, callback);
  }
  unlink(path: string, callback: Function) {
    this.on("UNLINK", path, callback);
  }
  unlock(path: string, callback: Function) {
    this.on("UNLOCK", path, callback);
  }
  unsubscribe(path: string, callback: Function) {
    this.on("UNSUBSCRIBE", path, callback);
  }
}

interface HTTPRequest {
  method: string;
  url: string;
}

interface HTTPResponse {
  writeHead(status: number): void;
  end(): void;
}

class HTTPRouter extends MethodRouter {
  lookup(request: HTTPRequest, response: HTTPResponse) {
    const { params, callback } = this.find(request.method, request.url);

    if (callback) {
      callback({ request, response, params });
      return;
    }

    response.writeHead(404);
    response.end();
  }
}

class EventRouter extends MethodRouter {
  async handle(event: FetchEvent): Promise<Response> {
    const request = event.request;
    const { params, callback } = this.find(
      request.method,
      this.pathname(request.url),
    );

    if (callback) {
      return await callback({ event, params });
    }

    const response = new Response(null, {
      status: 404,
    });
    return response;
  }

  pathname(url: string): string {
    const queryIndex = url.indexOf("?");
    const result = url.substring(
      url.indexOf("/", 8),
      queryIndex === -1 ? url.length : queryIndex,
    );

    //`/hello/hey/` and `/hello/hey` are treated the same
    if (result.endsWith("/")) {
      return result.slice(0, -1);
    }

    return result;
  }
}

export { EventRouter, HTTPRouter, MethodRouter };
