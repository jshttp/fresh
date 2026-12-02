import { once } from "node:events";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { fresh, type ResponseHeaders } from "./index.js";

describe("fresh(reqHeaders, res)", function () {
  it("accepts Node.js request headers and a server response", function () {
    const req = new IncomingMessage(new Socket());
    req.headers["if-none-match"] = '"foo"';

    const res = new ServerResponse(req);
    res.setHeader("ETag", '"foo"');

    expect(fresh(req.headers, res)).toBe(true);
  });

  it("ignores repeated If-Modified-Since lines from a Node.js request", async function () {
    const date = "Sat, 01 Jan 2000 00:00:00 GMT";
    const socket = new Socket();
    const server = createServer();
    const request = once(server, "request") as Promise<
      [IncomingMessage, ServerResponse]
    >;

    try {
      server.emit("connection", socket);
      socket.push(
        "GET / HTTP/1.1\r\nHost: example.com\r\n" +
          `If-Modified-Since: ${date}\r\nIf-Modified-Since: ${date}\r\n\r\n`,
      );
      const [req, res] = await request;
      res.setHeader("Last-Modified", date);

      expect(req.headersDistinct["if-modified-since"]).toEqual([date, date]);
      expect(fresh(req.headers, res)).toBe(true);
      expect(fresh(req.headersDistinct, res)).toBe(false);
    } finally {
      socket.destroy();
    }
  });

  it.each([
    { values: ['"other"', 'W/"foo,bar"'], expected: true },
    { values: ['W/"foo,bar"'], expected: true },
    { values: ["*"], expected: true },
    { values: ["*", '"foo,bar"'], expected: false },
    { values: ['"foo,bar"', "*"], expected: false },
  ])("handles If-None-Match lines $values", function ({ values, expected }) {
    expect(
      fresh({ "if-none-match": values }, response({ etag: '"foo,bar"' })),
    ).toBe(expected);
  });

  it.each([
    { values: ['"foo"'], expected: true },
    { values: ['"foo"', '"foo"'], expected: false },
  ])("reads the response ETag from $values", function ({ values, expected }) {
    expect(
      fresh({ "if-none-match": 'W/"foo"' }, response({ etag: values })),
    ).toBe(expected);
  });

  describe("with date validators", function () {
    const date = "Sun, 06 Nov 1994 08:49:37 GMT";

    it.each([
      { value: [date], expected: true },
      { value: [date, date], expected: false },
    ])("reads the request date from $value", function ({ value, expected }) {
      const res = response({ "last-modified": date });
      expect(fresh({ "if-modified-since": value }, res)).toBe(expected);
    });

    it.each([
      { value: [date], expected: true },
      { value: [date, date], expected: false },
      { value: 1, expected: false },
    ])("reads the response date from $value", function ({ value, expected }) {
      const res = response({ "last-modified": value });
      expect(fresh({ "if-modified-since": date }, res)).toBe(expected);
    });

    it.each([{ value: "" }, { value: [""] }])(
      "gives the empty If-None-Match value $value precedence over If-Modified-Since",
      function ({ value }) {
        const reqHeaders = {
          "if-none-match": value,
          "if-modified-since": date,
        };
        expect(fresh(reqHeaders, response({ "last-modified": date }))).toBe(
          false,
        );
      },
    );
  });

  it.each([
    { reqHeaders: {}, expected: false },
    { reqHeaders: { "if-none-match": "*" }, expected: true },
  ])(
    "skips response header reads for $reqHeaders",
    function ({ reqHeaders, expected }) {
      const getHeader = vi.fn(() => undefined);
      expect(fresh(reqHeaders, { getHeader })).toBe(expected);
      expect(getHeader).not.toHaveBeenCalled();
    },
  );

  it("calls getHeader with the response as its receiver", function () {
    const res = {
      etag: '"foo"',
      getHeader(name: string) {
        return name === "etag" ? this.etag : undefined;
      },
    };
    expect(fresh({ "if-none-match": '"foo"' }, res)).toBe(true);
  });

  describe("when a non-conditional GET is performed", function () {
    it("should be stale", function () {
      const reqHeaders = {};
      const res = response({});
      expect(fresh(reqHeaders, res)).toBe(false);
    });
  });

  describe("when requested with If-None-Match", function () {
    it.each([
      ['"foo", garbage', '"foo"'],
      ['garbage, "foo"', '"foo"'],
      ['"foo", "unterminated', '"foo"'],
      ['"foo" "bar"', '"foo"'],
      ['"foo", "a""b"', '"foo"'],
      ['"foo", w/"bar"', '"foo"'],
      ['"foo", W/bar', '"foo"'],
      ['W/ "foo"', '"foo"'],
      ['"foo"', '"foo", "bar"'],
      ['"foo"', '"foo" '],
      ['"foo"', 'W/W/"foo"'],
      ['""', '"'],
      ["foo", "foo"],
      ["W/foo", "foo"],
      ['"', '"'],
      ['"foo","bar"', '"foo","bar"'],
      ['W/"foo","bar"', '"foo","bar"'],
      ['W/"foo","bar"', 'W/"foo","bar"'],
      ['W/"foo', 'W/"foo'],
      ["W/foo", "W/foo"],
    ])("rejects malformed validators %j and %j", function (field, etag) {
      expect(fresh({ "if-none-match": field }, response({ etag }))).toBe(false);
    });

    it.each([
      ['"foo bar"', '"foo bar"'],
      ['"foo", "a b"', '"foo"'],
      ['"foo", "a\x7fb"', '"foo"'],
      ['"foo", "\u0100"', '"foo"'],
    ])(
      "compares tag contents as supplied in %j and %j",
      function (field, etag) {
        expect(fresh({ "if-none-match": field }, response({ etag }))).toBe(
          true,
        );
      },
    );

    it.each([
      ['"a","b"', false],
      ['"a","b", "c"', false],
      ['"a","b", ",", "c"', true],
      ['"a","b", ",", broken', false],
    ])(
      "checks tag boundaries and trailing entries in %j",
      function (field, expected) {
        const res = response({ etag: '","' });
        expect(fresh({ "if-none-match": field }, res)).toBe(expected);
      },
    );

    it.each([
      [', \t, W/"foo", ,', '"foo"'],
      ['"foo",', '"foo"'],
      ['"foo", ', '"foo"'],
      ['"foo"  ', '"foo"'],
      ['W/"foo",', '"foo"'],
      ['W/"foo"\t, "bar" \t', '"foo"'],
      ['"other", \t "foo"', '"foo"'],
      ['W/"foo,bar"', 'W/"foo,bar"'],
      ['""', 'W/""'],
      ['"a\\b"', '"a\\b"'],
      ['W/"\xff"', '"\xff"'],
    ])("matches valid validators %j and %j", function (field, etag) {
      expect(fresh({ "if-none-match": field }, response({ etag }))).toBe(true);
    });

    describe("when ETags match", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when ETags mismatch", function () {
      it.each(['"foo"', 'W/"foo"'])("should be stale for %s", function (value) {
        const reqHeaders = { "if-none-match": value };
        const res = response({ etag: '"bar"' });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("when at least one matches", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": ' "bar" , "foo"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it("should be fresh when the list is separated with tabs", function () {
        const reqHeaders = { "if-none-match": '"bar",\t"foo"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it.each([
        ['"foo" , "bar"', "with whitespace before a comma"],
        ['"bar","foo"', "without whitespace after commas"],
      ])("should match %s %s", function (noneMatch) {
        const reqHeaders = { "if-none-match": noneMatch };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when an entity-tag contains a comma", function () {
      it.each([
        ['W/"foo,bar"', 'W/"foo,bar"', true],
        ['W/"foo,bar", "baz"', '"baz"', true],
        ['W/"foo,bar"', 'W/"foo', false],
      ])(
        "should match %s against %s as %s",
        function (noneMatch, etag, expected) {
          const reqHeaders = { "if-none-match": noneMatch };
          const res = response({ etag });
          expect(fresh(reqHeaders, res)).toBe(expected);
        },
      );
    });

    describe("when etag is missing", function () {
      it("should be stale", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const res = response({});
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("when ETag is weak", function () {
      it("should be fresh on exact match", function () {
        const reqHeaders = { "if-none-match": 'W/"foo"' };
        const res = response({ etag: 'W/"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it("should be fresh on strong match", function () {
        const reqHeaders = { "if-none-match": 'W/"foo"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when ETag is strong", function () {
      it("should be fresh on exact match", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it("should be fresh on weak match", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const res = response({ etag: 'W/"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when * is given", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": "*" };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it("should get ignored if not only value", function () {
        const reqHeaders = { "if-none-match": '*, "bar"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });
  });

  describe("when requested with If-Modified-Since", function () {
    describe("when modified since the date", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({
          "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("when unmodified since the date", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const res = response({
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(true);
      });

      it("should be fresh when Last-Modified equals If-Modified-Since", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when Last-Modified is missing", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({});
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("with invalid If-Modified-Since date", function () {
      it("should be stale", function () {
        const reqHeaders = { "if-modified-since": "foo" };
        const res = response({
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("with invalid Last-Modified date", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({ "last-modified": "foo" });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });
  });

  describe("when requested with If-Modified-Since and If-None-Match", function () {
    describe("when both match", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const res = response({
          etag: '"foo"',
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when only ETag matches", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({
          etag: '"foo"',
          "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });

    describe("when only Last-Modified matches", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const res = response({
          etag: '"bar"',
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });

    describe("when none match", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const res = response({
          etag: '"bar"',
          "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });
  });

  describe("when requested with Cache-Control: no-cache", function () {
    it("should be stale", function () {
      const req = new IncomingMessage(new Socket());
      req.headers["cache-control"] = " no-cache";
      const res = response({});
      expect(fresh(req.headers, res)).toBe(false);
    });

    describe("when ETags match", function () {
      it.each([" no-cache", " No-Cache"])(
        "should be fresh with %s",
        function (cacheControl) {
          const reqHeaders = {
            "cache-control": cacheControl,
            "if-none-match": '"foo"',
          };
          const res = response({ etag: '"foo"' });
          expect(fresh(reqHeaders, res)).toBe(true);
        },
      );
    });

    describe("when unmodified since the date", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "cache-control": " no-cache",
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const res = response({
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        });
        expect(fresh(reqHeaders, res)).toBe(true);
      });
    });
  });

  describe("when requested with Cache-Control without no-cache", function () {
    it.each(["max-age=0", 'ext="a,no-cache,b"'])(
      "should be fresh when ETags match with %s",
      function (cacheControl) {
        const reqHeaders = {
          "cache-control": cacheControl,
          "if-none-match": '"foo"',
        };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(true);
      },
    );
  });
});

function response(
  headers: Record<string, ReturnType<ResponseHeaders["getHeader"]>>,
): ResponseHeaders {
  return {
    getHeader(name) {
      return headers[name];
    },
  };
}
