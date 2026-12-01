import { describe, test } from "vitest";
import { fresh, type ResponseHeaders } from "./index.js";

const _fresh = fresh;

describe("If-None-Match", () => {
  const res = response({ etag: '"foo"' });
  const resWithLastTag = response({ etag: '"buzz"' });

  test("star", async ({ bench }) => {
    await bench("fresh", () => {
      _fresh({ "if-none-match": "*" }, res);
    }).run();
  });

  test("single etag", async ({ bench }) => {
    await bench("fresh", () => {
      _fresh({ "if-none-match": '"foo"' }, res);
    }).run();
  });

  test("several etags", async ({ bench }) => {
    await bench("fresh", () => {
      _fresh(
        { "if-none-match": '"foo", "bar", "fizz", "buzz"' },
        resWithLastTag,
      );
    }).run();
  });
});

describe("If-Modified-Since", () => {
  const res = response({ "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" });

  test("not modified", async ({ bench }) => {
    await bench("fresh", () => {
      _fresh({ "if-modified-since": "Fri, 01 Jan 2010 00:00:00 GMT" }, res);
    }).run();
  });

  test("modified", async ({ bench }) => {
    await bench("fresh", () => {
      _fresh({ "if-modified-since": "Mon, 01 Jan 1990 00:00:00 GMT" }, res);
    }).run();
  });
});

function response(headers: Record<string, string>): ResponseHeaders {
  return {
    getHeader(name) {
      return headers[name];
    },
  };
}
