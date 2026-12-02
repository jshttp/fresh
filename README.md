# fresh

[![NPM Version][npm-image]][npm-url]
[![NPM Downloads][downloads-image]][downloads-url]
[![Node.js Version][node-version-image]][node-version-url]
[![Build Status][ci-image]][ci-url]
[![Test Coverage][coverage-image]][coverage-url]

HTTP response freshness testing

## Installation

This is a [Node.js](https://nodejs.org/en/) module available through the
[npm registry](https://www.npmjs.com/). Installation is done using the
[`npm install` command](https://docs.npmjs.com/getting-started/installing-npm-packages-locally):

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
receives a lowercase header name and returns `undefined` for a missing header.

Request validators can be strings or arrays of field values. Repeated
`If-None-Match` lines form one ETag list. Repeated `If-Modified-Since` lines
are ignored. A response validator must have a single value.
The ETag matcher requires quoted tags, checks list boundaries, and compares
tag contents as supplied.

When the response is still "fresh" in the client's cache `true` is
returned, otherwise `false` is returned to indicate that the client
cache is now stale and the full response should be sent.

A request with `Cache-Control: no-cache` can still get a `304 Not Modified`
response when its validator matches. A `304` successfully revalidates the
stored response with the origin server. See
[RFC 9111 §5.2.1.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.1.4).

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
  // perform server logic
  // ... including adding ETag / Last-Modified response headers

  if (fresh(req.headers, res)) {
    // client has a fresh copy of resource
    res.statusCode = 304;
    res.end();
    return;
  }

  // send the resource
  res.statusCode = 200;
  res.end("hello, world!");
});

server.listen(3000);
```

### Using with Fetch

```js
const reqHeaders = {
  "if-none-match": request.headers.get("if-none-match") ?? undefined,
  "if-modified-since": request.headers.get("if-modified-since") ?? undefined,
};

const isFresh = fresh(reqHeaders, {
  getHeader(name) {
    return response.headers.get(name) ?? undefined;
  },
});
```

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
