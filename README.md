# fresh

[![NPM Version][npm-image]][npm-url]
[![NPM Downloads][downloads-image]][downloads-url]
[![Node.js Version][node-version-image]][node-version-url]
[![Build Status][ci-image]][ci-url]
[![Test Coverage][coverage-image]][coverage-url]

HTTP response freshness and request precondition testing.

## Installation

```
$ npm install fresh
```

## API

```js
import { allowsRange, fresh, preconditionFailed } from "fresh";
```

Check freshness of the response using a lowercase-keyed request headers object and a response object with a `getHeader(name)` method. The method uses lowercase header names. A header value of `null` or `undefined` is treated as missing on both the request and response.

### fresh(reqHeaders, res)

`fresh()` returns `true` when the request validators allow a `304 Not Modified` for the selected representation. It returns `false` when the request has no validators or validation fails. The caller decides whether the request method and response status permit a `304`.

The `FreshHeaders` type includes `if-none-match` and `if-modified-since`. `fresh()` reads the response’s `etag` or `last-modified` header as needed.

### preconditionFailed(reqHeaders, res)

Check the GET and HEAD validators that can lead to `412 Precondition Failed`. Returns `true` if a precondition fails and `false` otherwise.

`If-Match` uses strong ETag comparison and takes precedence over `If-Unmodified-Since`. A selected representation satisfies `If-Match: *` even without an ETag.

The `PreconditionHeaders` type includes `if-match` and `if-unmodified-since`. `preconditionFailed()` reads the response’s `etag` or `last-modified` header as needed.

### allowsRange(reqHeaders, res, options?)

For a GET with `Range`, call `allowsRange()` after checking for `412` and `304`. It returns `true` if `If-Range` is absent or matches the selected representation. If it returns `true`, process `Range` as usual. If it returns `false`, ignore `Range` and send the full representation.

An ETag must match exactly and be strong. Characters inside the quotes are compared as supplied. To allow an HTTP-date match, pass `{ lastModifiedIsStrong: true }` when the caller knows the response’s `Last-Modified` is a [strong validator](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8.2.2). The date must match exactly.

The `RangeHeaders` type accepts `range` and `if-range`. `allowsRange()` checks `If-Range` and reads the response’s `etag` or `last-modified` header as needed.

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
import { fresh, preconditionFailed } from "fresh";

const server = createServer(function (req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }

  res.statusCode = 200;
  res.setHeader("ETag", '"hello-world-v1"');

  const headers = req.headersDistinct;

  if (preconditionFailed(headers, res)) {
    res.statusCode = 412;
    res.end();
    return;
  }

  if (fresh(headers, res)) {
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
