# fresh

[![NPM Version][npm-image]][npm-url]
[![NPM Downloads][downloads-image]][downloads-url]
[![Node.js Version][node-version-image]][node-version-url]
[![Build Status][ci-image]][ci-url]
[![Test Coverage][coverage-image]][coverage-url]

HTTP response freshness testing.

## Installation

```
$ npm install fresh
```

## API

```js
import { fresh } from "fresh";
```

### fresh(reqHeaders, res)

Check freshness of the response using a lowercase-keyed request headers
object and a response object with a `getHeader(name)` method. The method
receives a lowercase header name. A header value of `null` or `undefined` is
treated as missing on both the request and response.

`fresh()` returns `true` when the request validators allow a
`304 Not Modified` for the selected representation. It returns `false`
when the request has no validators or validation fails. The caller
decides whether the request method and response status permit a `304`.

## Example

### API usage

```js
const reqHeaders = { "if-none-match": '"foo"' };
const headers = { etag: '"bar"' };
const res = {
  getHeader(name) {
    return headers[name];
  },
};

fresh(reqHeaders, res);
// => false

headers.etag = '"foo"';
fresh(reqHeaders, res);
// => true
```

### Using with Node.js http server

```js
import { createServer } from "node:http";
import { fresh } from "fresh";

const server = createServer(function (req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader("ETag", '"hello-world-v1"');

  if (fresh(req.headersDistinct, res)) {
    res.statusCode = 304;
    res.end();
    return;
  }

  res.end("hello, world!");
});

server.listen(3000);
```

### Using with Fetch

```js
const reqHeaders = {
  "if-none-match": request.headers.get("if-none-match"),
  "if-modified-since": request.headers.get("if-modified-since"),
};

const isFresh = fresh(reqHeaders, {
  getHeader(name) {
    return response.headers.get(name);
  },
});
```

## Known Issues

This module is designed to only follow the HTTP specifications, not
to work-around all kinds of client bugs (especially since this module
typically does not receive enough information to understand what the
client actually is).

There is a known issue that in certain versions of Safari, Safari
will incorrectly make a request that allows this module to validate
freshness of the resource even when Safari does not have a
representation of the resource in the cache. The module
[jumanji](https://www.npmjs.com/package/jumanji) can be used in
an Express application to work-around this issue and also provides
links to further reading on this Safari bug.

## License

[MIT](LICENSE)

[ci-image]: https://img.shields.io/github/actions/workflow/status/jshttp/fresh/ci.yml?branch=master&label=ci
[ci-url]: https://github.com/jshttp/fresh/actions/workflows/ci.yml
[npm-image]: https://img.shields.io/npm/v/fresh.svg
[npm-url]: https://npmjs.org/package/fresh
[node-version-image]: https://img.shields.io/node/v/fresh.svg
[node-version-url]: https://nodejs.org/en/
[coverage-image]: https://img.shields.io/codecov/c/gh/jshttp/fresh
[coverage-url]: https://codecov.io/gh/jshttp/fresh
[downloads-image]: https://img.shields.io/npm/dm/fresh.svg
[downloads-url]: https://npmjs.org/package/fresh
