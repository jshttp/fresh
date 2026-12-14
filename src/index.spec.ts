import { once } from "node:events";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import {
  allowsRange,
  fresh,
  preconditionFailed,
  type Response,
} from "./index.js";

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
    { values: null, expected: false },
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
      { value: null, expected: false },
    ])("reads the request date from $value", function ({ value, expected }) {
      const res = response({ "last-modified": date });
      expect(fresh({ "if-modified-since": value }, res)).toBe(expected);
    });

    it.each([
      { value: [date], expected: true },
      { value: [date, date], expected: false },
      { value: 1, expected: false },
      { value: null, expected: false },
    ])("reads the response date from $value", function ({ value, expected }) {
      const res = response({ "last-modified": value });
      expect(fresh({ "if-modified-since": date }, res)).toBe(expected);
    });

    it("falls back to If-Modified-Since when If-None-Match is null", function () {
      const reqHeaders = {
        "if-none-match": null,
        "if-modified-since": date,
      };
      expect(fresh(reqHeaders, response({ "last-modified": date }))).toBe(true);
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

      it.each([" *", "* ", "\t*\t"])(
        "should be fresh with optional whitespace in %j",
        function (value) {
          const reqHeaders = { "if-none-match": value };
          const res = response({ etag: '"foo"' });
          expect(fresh(reqHeaders, res)).toBe(true);
        },
      );

      it("should get ignored if not only value", function () {
        const reqHeaders = { "if-none-match": '*, "bar"' };
        const res = response({ etag: '"foo"' });
        expect(fresh(reqHeaders, res)).toBe(false);
      });
    });
  });

  describe("when requested with If-Modified-Since", function () {
    it.each([
      "Sun, 06 Nov 1994 08:49:37 GMT",
      "Mon, 06 Nov 1994 08:49:37 GMT",
      "sUn, 06 nOv 1994 08:49:37 gMt",
      "Sun Nov  6 08:49:37 1994",
      "Mon Nov  6 08:49:37 1994",
      "sUn nOv  6 08:49:37 1994",
      "Sun Nov 06 08:49:37 1994",
    ])("compares HTTP dates in UTC for %s", function (date) {
      const earlier = { "if-modified-since": "Sun, 06 Nov 1994 08:49:36 GMT" };
      const equal = { "if-modified-since": "Sun, 06 Nov 1994 08:49:37 GMT" };
      const res = response({ "last-modified": date });

      expect(fresh(earlier, res)).toBe(false);
      expect(fresh(equal, res)).toBe(true);
      expect(
        fresh(
          { "if-modified-since": date },
          response({
            "last-modified": equal["if-modified-since"],
          }),
        ),
      ).toBe(true);
    });

    it.each(
      [
        "JAN",
        "FEB",
        "MAR",
        "APR",
        "MAY",
        "JUN",
        "JUL",
        "AUG",
        "SEP",
        "OCT",
        "NOV",
        "DEC",
      ].map((month, index) => ({ month, index })),
    )("orders dates with month $month", function ({ month, index }) {
      const start = Date.UTC(2000, index, 1);
      const date = `Sat, 01 ${month} 2000 00:00:00 GMT`;
      const res = response({ "last-modified": date });

      expect(
        fresh(
          { "if-modified-since": new Date(start - 1000).toUTCString() },
          res,
        ),
      ).toBe(false);
      expect(
        fresh({ "if-modified-since": new Date(start).toUTCString() }, res),
      ).toBe(true);
      expect(
        fresh(
          { "if-modified-since": date },
          response({ "last-modified": new Date(start).toUTCString() }),
        ),
      ).toBe(true);
    });

    it.each([
      "1994-11-06T08:49:37Z",
      "Sun, 06 Nov 1994 08:49:37 UTC",
      "Sun, 06 Nov 1994 08:49:37 GMT+0000",
      "Sun, /@ Nov 1994 08:49:37 GMT",
      "Sun, 06 Nov 1994 08.49:37 GMT",
      "Sun, 06 Nov 1994 08:3C:37 GMT",
      "Sun, 06 Xyz 1994 08:49:37 GMT",
      "Sun, 06 JaŮ 1994 08:49:37 GMT",
      "Sun, 06 Nov 1994 08:49:37 GMŔ",
      "SuŮ, 06 Nov 1994 08:49:37 GMT",
      "Foo, 06 Nov 1994 08:49:37 GMT",
      "Foo Nov  6 08:49:37 1994",
      "Foo, 06-Nov-94 08:49:37 GMT",
      "Sun, 06-Nov-94 08:49:37 GMT",
      "123, 06 Nov 1994 08:49:37 GMT",
      "F0o, 06 Nov 1994 08:49:37 GMT",
      "Fo{, 06 Nov 1994 08:49:37 GMT",
      "Fóo, 06 Nov 1994 08:49:37 GMT",
      "F0o Nov  6 08:49:37 1994",
      "F0o, 06-Nov-94 08:49:37 GMT",
      "Funday, 06-Nov-94 08:49:37 GMT",
      "Sat, 00 Jan 2000 00:00:00 GMT",
      "Sat, 32 Jan 2000 00:00:00 GMT",
      "Sun, 06 Nov 1994 24:00:00 GMT",
      "Sun, 06 Nov 1994 23:59:61 GMT",
      "Sun, 06 Nov 1994 08:49:37 GMT\n",
    ])("rejects invalid HTTP dates %j", function (date) {
      expect(
        fresh(
          { "if-modified-since": date },
          response({
            "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
          }),
        ),
      ).toBe(false);
      expect(
        fresh(
          { "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT" },
          response({ "last-modified": date }),
        ),
      ).toBe(false);
    });

    it.each([
      "Sat, 01 Jan 2000 00:00:00 GMT",
      "Mon, 31 Jan 2000 00:00:00 GMT",
      "Tue, 29 Feb 2100 00:00:00 GMT",
      "Tue, 30 Feb 2000 00:00:00 GMT",
      "Wed, 31 Apr 2024 00:00:00 GMT",
    ])(
      "accepts days 1 through 31 without checking the month length in %s",
      function (date) {
        const res = response({ "last-modified": date });

        expect(fresh({ "if-modified-since": date }, res)).toBe(true);
      },
    );

    it("accepts second 60 outside the last minute of the day", function () {
      const date = "Sun, 06 Nov 1994 08:49:60 GMT";
      expect(
        fresh(
          { "if-modified-since": date },
          response({ "last-modified": date }),
        ),
      ).toBe(true);
    });

    it("orders a leap second between the seconds around it", function () {
      const leap = response({
        "last-modified": "Sat, 31 Dec 2016 23:59:60 GMT",
      });
      expect(
        fresh({ "if-modified-since": "Sat, 31 Dec 2016 23:59:59 GMT" }, leap),
      ).toBe(false);
      expect(
        fresh({ "if-modified-since": "Sat, 31 Dec 2016 23:59:60 GMT" }, leap),
      ).toBe(true);
      expect(
        fresh({ "if-modified-since": "Sun, 01 Jan 2017 00:00:00 GMT" }, leap),
      ).toBe(true);
      expect(
        fresh(
          { "if-modified-since": "Sat, 31 Dec 2016 23:59:60 GMT" },
          response({
            "last-modified": "Sun, 01 Jan 2017 00:00:00 GMT",
          }),
        ),
      ).toBe(false);
    });

    it("applies the RFC 850 year cutoff to the date and time", function () {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(Date.UTC(2026, 11, 2, 12));
        const now = { "if-modified-since": "Wed, 02 Dec 2026 12:00:00 GMT" };
        const boundary = {
          "if-modified-since": "Wed, 02 Dec 2076 12:00:00 GMT",
        };
        const future = response({
          "last-modified": "wEDNESDAY, 02-dEc-76 12:00:00 gMt",
        });
        const past = response({
          "last-modified": "Thursday, 02-Dec-76 12:00:01 GMT",
        });

        expect(fresh(now, future)).toBe(false);
        expect(fresh(boundary, future)).toBe(true);
        expect(fresh(now, past)).toBe(true);
        expect(
          fresh({ "if-modified-since": "Thu, 02 Dec 1976 12:00:00 GMT" }, past),
        ).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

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

describe("preconditionFailed(reqHeaders, res)", function () {
  const date = "Sat, 01 Jan 2000 00:00:00 GMT";
  const older = "Fri, 31 Dec 1999 23:59:59 GMT";
  const newer = "Sat, 01 Jan 2000 00:00:01 GMT";

  it.each([
    { field: '"foo,bar"', etag: '"foo,bar"', expected: false },
    { field: ['W/"foo,bar"', '"foo,bar"'], etag: '"foo,bar"', expected: false },
    { field: '"other", "foo,bar" ', etag: ['"foo,bar"'], expected: false },
    { field: 'W/"foo,bar"', etag: '"foo,bar"', expected: true },
    { field: '"foo,bar"', etag: 'W/"foo,bar"', expected: true },
    { field: 'W/"foo,bar"', etag: 'W/"foo,bar"', expected: true },
    { field: '"foo,bar"', etag: undefined, expected: true },
    { field: '"foo,bar", broken', etag: '"foo,bar"', expected: true },
    { field: ["*", '"foo,bar"'], etag: '"foo,bar"', expected: true },
    { field: "", etag: '"foo,bar"', expected: true },
  ])(
    "checks If-Match $field against $etag",
    function ({ field, etag, expected }) {
      expect(
        preconditionFailed({ "if-match": field }, response({ etag })),
      ).toBe(expected);
    },
  );

  it.each([
    { value: older, lastModified: date, expected: true },
    { value: date, lastModified: date, expected: false },
    { value: newer, lastModified: date, expected: false },
    { value: [older], lastModified: date, expected: true },
    { value: [older, older], lastModified: date, expected: false },
    { value: "December 31, 1999", lastModified: date, expected: false },
    { value: older, lastModified: "invalid", expected: false },
    { value: older, lastModified: null, expected: false },
  ])(
    "checks If-Unmodified-Since $value against $lastModified",
    function ({ value, lastModified, expected }) {
      expect(
        preconditionFailed(
          { "if-unmodified-since": value },
          response({ "last-modified": lastModified }),
        ),
      ).toBe(expected);
    },
  );

  it.each([
    { match: '"current"', since: older, expected: false },
    { match: '"other"', since: newer, expected: true },
    { match: null, since: older, expected: true },
  ])(
    "gives If-Match $match precedence over If-Unmodified-Since",
    function ({ match, since, expected }) {
      const res = response({ etag: '"current"', "last-modified": date });
      expect(
        preconditionFailed(
          {
            "if-match": match,
            "if-unmodified-since": since,
          },
          res,
        ),
      ).toBe(expected);
    },
  );

  it.each([
    { match: '"other"', expected: true },
    { match: '"current"', expected: false },
  ])(
    "checks If-Match $match before freshness on GET and HEAD",
    function ({ match, expected }) {
      const reqHeaders = { "if-match": match, "if-none-match": '"current"' };
      const res = response({ etag: '"current"' });
      expect(preconditionFailed(reqHeaders, res)).toBe(expected);
      expect(fresh(reqHeaders, res)).toBe(true);
    },
  );

  it("accepts If-Match: * without requiring an ETag", function () {
    const getHeader = vi.fn(() => undefined);
    expect(preconditionFailed({ "if-match": ["*"] }, { getHeader })).toBe(
      false,
    );
    expect(getHeader).not.toHaveBeenCalled();
  });

  it("ignores If-Modified-Since when checking for 412", function () {
    const req = new IncomingMessage(new Socket());
    req.headers["if-modified-since"] = date;
    const getHeader = vi.fn(() => date);
    expect(preconditionFailed(req.headers, { getHeader })).toBe(false);
    expect(getHeader).not.toHaveBeenCalled();
  });
});

describe("allowsRange(reqHeaders, res)", function () {
  const date = "Sat, 01 Jan 2000 00:00:00 GMT";
  const strongDate = { lastModifiedIsStrong: true };

  it.each([{}, { "if-range": null }])(
    "allows Range without If-Range in %j",
    function (reqHeaders) {
      const getHeader = vi.fn(() => undefined);
      expect(allowsRange(reqHeaders, { getHeader })).toBe(true);
      expect(getHeader).not.toHaveBeenCalled();
    },
  );

  it("allows a request with Range as its only header", function () {
    const req = new IncomingMessage(new Socket());
    req.headers.range = "bytes=0-99";
    const getHeader = vi.fn(() => undefined);

    expect(allowsRange(req.headers, { getHeader })).toBe(true);
    expect(getHeader).not.toHaveBeenCalled();
  });

  it.each([
    { value: '"foo,bar"', etag: '"foo,bar"', expected: true },
    { value: ['"foo"'], etag: ['"foo"'], expected: true },
    { value: '"foo"', etag: '"bar"', expected: false },
    { value: '"foo"', etag: 'W/"foo"', expected: false },
    { value: 'W/"foo"', etag: '"foo"', expected: false },
    { value: 'W/"foo"', etag: 'W/"foo"', expected: false },
    { value: '"foo"', etag: undefined, expected: false },
    { value: '"foo"', etag: ['"foo"', '"foo"'], expected: false },
    { value: ['"foo"', '"foo"'], etag: '"foo"', expected: false },
    { value: '"foo", "bar"', etag: '"foo", "bar"', expected: false },
    { value: '"foo bar"', etag: '"foo bar"', expected: true },
    { value: '"\u0100\x7f"', etag: '"\u0100\x7f"', expected: true },
    { value: '""', etag: '""', expected: true },
    { value: '"foo', etag: '"foo', expected: false },
    { value: '"foo" ', etag: '"foo" ', expected: false },
    { value: "*", etag: "*", expected: false },
    { value: "", etag: "", expected: false },
    { value: 1, etag: '"foo"', expected: false },
  ])(
    "checks If-Range $value against ETag $etag",
    function ({ value, etag, expected }) {
      expect(allowsRange({ "if-range": value }, response({ etag }))).toBe(
        expected,
      );
    },
  );

  it.each([
    { value: date, lastModified: date, expected: true },
    { value: [date], lastModified: [date], expected: true },
    {
      value: "Sat Jan  1 00:00:00 2000",
      lastModified: date,
      expected: true,
    },
    {
      value: "Sat, 01 Jan 2000 00:00:01 GMT",
      lastModified: date,
      expected: false,
    },
    {
      value: "Fri, 31 Dec 1999 23:59:59 GMT",
      lastModified: date,
      expected: false,
    },
    { value: date, lastModified: undefined, expected: false },
    { value: date, lastModified: [date, date], expected: false },
    { value: "invalid", lastModified: "invalid", expected: false },
  ])(
    "checks If-Range $value against strong Last-Modified $lastModified",
    function ({ value, lastModified, expected }) {
      expect(
        allowsRange(
          { "if-range": value },
          response({ "last-modified": lastModified }),
          strongDate,
        ),
      ).toBe(expected);
    },
  );

  it("requires the caller to establish that Last-Modified is strong", function () {
    const getHeader = vi.fn(() => date);
    expect(allowsRange({ "if-range": date }, { getHeader })).toBe(false);
    expect(getHeader).not.toHaveBeenCalled();
  });
});

function response(
  headers: Record<string, ReturnType<Response["getHeader"]>>,
): Response {
  return {
    getHeader(name) {
      return headers[name];
    },
  };
}
