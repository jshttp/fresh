import { describe, expect, it } from "vitest";
import { fresh } from "./index.js";

describe("fresh(reqHeaders, resHeaders)", function () {
  describe("when a non-conditional GET is performed", function () {
    it("should be stale", function () {
      const reqHeaders = {};
      const resHeaders = {};
      expect(fresh(reqHeaders, resHeaders)).toBe(false);
    });
  });

  describe("when requested with If-None-Match", function () {
    describe("when ETags match", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when ETags mismatch", function () {
      it("should be stale", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const resHeaders = { etag: '"bar"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("when at least one matches", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": ' "bar" , "foo"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it("should be fresh when the list is separated with tabs", function () {
        const reqHeaders = { "if-none-match": '"bar",\t"foo"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it.each([
        ['"foo" , "bar"', "with whitespace before a comma"],
        ['"bar","foo"', "without whitespace after commas"],
      ])("should match %s %s", function (noneMatch) {
        const reqHeaders = { "if-none-match": noneMatch };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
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
          const resHeaders = { etag };
          expect(fresh(reqHeaders, resHeaders)).toBe(expected);
        },
      );
    });

    describe("when etag is missing", function () {
      it("should be stale", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const resHeaders = {};
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("when ETag is weak", function () {
      it("should be fresh on exact match", function () {
        const reqHeaders = { "if-none-match": 'W/"foo"' };
        const resHeaders = { etag: 'W/"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it("should be fresh on strong match", function () {
        const reqHeaders = { "if-none-match": 'W/"foo"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when ETag is strong", function () {
      it("should be fresh on exact match", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it("should be fresh on weak match", function () {
        const reqHeaders = { "if-none-match": '"foo"' };
        const resHeaders = { etag: 'W/"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when * is given", function () {
      it("should be fresh", function () {
        const reqHeaders = { "if-none-match": "*" };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it("should get ignored if not only value", function () {
        const reqHeaders = { "if-none-match": '*, "bar"' };
        const resHeaders = { etag: '"foo"' };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });
  });

  describe("when requested with If-Modified-Since", function () {
    describe("when modified since the date", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = { "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT" };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("when unmodified since the date", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const resHeaders = { "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });

      it("should be fresh when Last-Modified equals If-Modified-Since", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = { "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when Last-Modified is missing", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = {};
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("with invalid If-Modified-Since date", function () {
      it("should be stale", function () {
        const reqHeaders = { "if-modified-since": "foo" };
        const resHeaders = { "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("with invalid Last-Modified date", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = { "last-modified": "foo" };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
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
        const resHeaders = {
          etag: '"foo"',
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when only ETag matches", function () {
      it("should be fresh", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = {
          etag: '"foo"',
          "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        expect(fresh(reqHeaders, resHeaders)).toBe(true);
      });
    });

    describe("when only Last-Modified matches", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const resHeaders = {
          etag: '"bar"',
          "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });

    describe("when none match", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "if-none-match": '"foo"',
          "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT",
        };
        const resHeaders = {
          etag: '"bar"',
          "last-modified": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });
  });

  describe("when requested with Cache-Control: no-cache", function () {
    it("should be stale", function () {
      const reqHeaders = { "cache-control": " no-cache" };
      const resHeaders = {};
      expect(fresh(reqHeaders, resHeaders)).toBe(false);
    });

    describe("when ETags match", function () {
      it.each([" no-cache", " No-Cache"])(
        "should be stale with %s",
        function (cacheControl) {
          const reqHeaders = {
            "cache-control": cacheControl,
            "if-none-match": '"foo"',
          };
          const resHeaders = { etag: '"foo"' };
          expect(fresh(reqHeaders, resHeaders)).toBe(false);
        },
      );
    });

    describe("when unmodified since the date", function () {
      it("should be stale", function () {
        const reqHeaders = {
          "cache-control": " no-cache",
          "if-modified-since": "Sat, 01 Jan 2000 01:00:00 GMT",
        };
        const resHeaders = { "last-modified": "Sat, 01 Jan 2000 00:00:00 GMT" };
        expect(fresh(reqHeaders, resHeaders)).toBe(false);
      });
    });
  });

  describe("when requested with Cache-Control without no-cache", function () {
    it("should be fresh when ETags match", function () {
      const reqHeaders = {
        "cache-control": "max-age=0",
        "if-none-match": '"foo"',
      };
      const resHeaders = { etag: '"foo"' };
      expect(fresh(reqHeaders, resHeaders)).toBe(true);
    });
  });
});
