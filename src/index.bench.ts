import { describe, test } from "vitest";
import { fresh as freshExport } from "./index.js";

const fresh = freshExport;

describe("If-None-Match", () => {
  test("star", async ({ bench }) => {
    await bench("fresh", () => {
      fresh({ "if-none-match": "*" }, { etag: '"foo"' });
    }).run();
  });

  test("single etag", async ({ bench }) => {
    await bench("fresh", () => {
      fresh({ "if-none-match": '"foo"' }, { etag: '"foo"' });
    }).run();
  });

  test("several etags", async ({ bench }) => {
    await bench("fresh", () => {
      fresh(
        { "if-none-match": '"foo", "bar", "fizz", "buzz"' },
        { etag: '"buzz"' },
      );
    }).run();
  });
});

describe("If-Modified-Since", () => {
  const resHeaders = { "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" };

  test("not modified", async ({ bench }) => {
    await bench("fresh", () => {
      fresh(
        { "if-modified-since": "Fri, 01 Jan 2010 00:00:00 GMT" },
        resHeaders,
      );
    }).run();
  });

  test("modified", async ({ bench }) => {
    await bench("fresh", () => {
      fresh(
        { "if-modified-since": "Mon, 01 Jan 1990 00:00:00 GMT" },
        resHeaders,
      );
    }).run();
  });
});
