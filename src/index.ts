/*!
 * fresh
 * Copyright(c) 2012 TJ Holowaychuk
 * Copyright(c) 2016-2017 Douglas Christopher Wilson
 * MIT Licensed
 */

const HTAB = 0x09;
const SPACE = 0x20;
const DOUBLE_QUOTE = 0x22;
const COMMA = 0x2c;
const COLON = 0x3a;

const RFC850_DATE =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), [0-9]{2}-[a-z]{3}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/i;
const ASCTIME_DATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [a-z]{3} [ 0-9][0-9] [0-9]{2}:[0-9]{2}:[0-9]{2} [0-9]{4}$/i;
const GMT = 0x676d74;
const TICKS_PER_DAY = 24 * 60 * 61;

export type HeaderValue =
  string | readonly string[] | number | null | undefined;

/** Lowercase request headers read by {@link fresh} when checking for a 304. */
export interface FreshHeaders {
  /**
   * An HTTP-date. The response is fresh if Last-Modified is at or before this
   * date. If-None-Match takes precedence.
   */
  "if-modified-since"?: HeaderValue;
  /**
   * An ETag list or `*`. The response is fresh if an ETag matches using weak
   * comparison, or if `*` matches the selected representation.
   */
  "if-none-match"?: HeaderValue;
}

/** Lowercase request headers read by {@link preconditionFailed} when checking for a 412. */
export interface PreconditionHeaders {
  /**
   * An ETag list or `*`. The precondition passes if an ETag matches using strong
   * comparison, or if `*` matches the selected representation. This header takes
   * precedence over If-Unmodified-Since.
   */
  "if-match"?: HeaderValue;
  /**
   * An HTTP-date. The precondition fails if Last-Modified is later than this
   * date. If-Match takes precedence.
   */
  "if-unmodified-since"?: HeaderValue;
}

/** Lowercase request headers read by {@link allowsRange} when evaluating If-Range. */
export interface RangeHeaders {
  /**
   * A single strong ETag or HTTP-date. An exact match lets the caller continue
   * processing Range. Date matching requires `lastModifiedIsStrong`.
   */
  "if-range"?: HeaderValue;
}

/**
 * A lowercase-keyed request header map, such as Node.js `req.headers` or
 * `req.headersDistinct`. Each helper reads only the fields it needs.
 */
export type Headers = Readonly<Record<string, HeaderValue>>;

/** A response that provides validators through a header getter. */
export interface Response {
  /** Read `etag` or `last-modified` by its lowercase name as needed. */
  getHeader(name: string): HeaderValue;
}

/**
 * Check freshness of the response using request and response headers.
 */
export function fresh(headers: FreshHeaders | Headers, res: Response): boolean {
  const noneMatch = listHeader(headers["if-none-match"]);
  if (noneMatch !== undefined) return matchesTag(noneMatch, res, false);

  const modifiedSince = singleHeader(headers["if-modified-since"]);
  if (modifiedSince === undefined) return false;

  const lastModified = singleHeader(res.getHeader("last-modified"));
  return (
    lastModified !== undefined &&
    parseHttpDate(lastModified) <= parseHttpDate(modifiedSince)
  );
}

/**
 * Return true when a GET or HEAD precondition calls for a 412 response.
 */
export function preconditionFailed(
  headers: PreconditionHeaders | Headers,
  res: Response,
): boolean {
  const match = listHeader(headers["if-match"]);
  if (match !== undefined) return !matchesTag(match, res, true);

  const unmodifiedSince = singleHeader(headers["if-unmodified-since"]);
  if (unmodifiedSince === undefined) return false;

  const lastModified = singleHeader(res.getHeader("last-modified"));
  return (
    lastModified !== undefined &&
    parseHttpDate(lastModified) > parseHttpDate(unmodifiedSince)
  );
}

export interface AllowsRangeOptions {
  /**
   * Allow an exact date match for If-Range. Set this to true only when the
   * representation could not have changed twice in the second indicated by
   * Last-Modified. Otherwise, a date-based If-Range falls back to a full response.
   *
   * @defaultValue false
   * @see https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8.2.2
   */
  lastModifiedIsStrong?: boolean;
}

/**
 * Return true when If-Range is absent or matches the selected representation.
 */
export function allowsRange(
  headers: RangeHeaders | Headers,
  res: Response,
  options?: AllowsRangeOptions,
): boolean {
  const value = headers["if-range"];
  if (value == null) return true;

  const ifRange = singleHeader(value);
  if (ifRange === undefined) return false;

  // Supports strong etags only.
  if (ifRange.charCodeAt(0) === DOUBLE_QUOTE) {
    return (
      ifRange.indexOf('"', 1) === ifRange.length - 1 &&
      ifRange === singleHeader(res.getHeader("etag"))
    );
  }

  if (!options?.lastModifiedIsStrong) return false;
  const lastModified = singleHeader(res.getHeader("last-modified"));
  return (
    lastModified !== undefined &&
    parseHttpDate(lastModified) === parseHttpDate(ifRange)
  );
}

function matchesTag(field: string, res: Response, strong: boolean): boolean {
  if (field === "") return false;
  if (field.replace(/^[ \t]+|[ \t]+$/g, "") === "*") return true;

  const etag = singleHeader(res.getHeader("etag"));
  return etag !== undefined && hasTag(field, etag, strong);
}

function listHeader(value: HeaderValue): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.length === 1 ? value[0] : value.join(", ");
  }
}

function singleHeader(value: HeaderValue | number): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.length === 1 ? value[0] : undefined;
  }
}

/**
 * Parse an HTTP date into a number that preserves chronological order.
 */
function parseHttpDate(date: string): number {
  let day: number;
  let monthStart: number;
  let year: number;
  let timeStart: number;
  let shortYear = false;

  // IMF-fixdate: "Sun, 06 Nov 1994 08:49:37 GMT".
  if (
    date.length === 29 &&
    isWeekday(readAsciiToken(date, 0)) &&
    date.charCodeAt(3) === COMMA &&
    date.charCodeAt(4) === SPACE &&
    date.charCodeAt(25) === SPACE &&
    readAsciiToken(date, 26) === GMT &&
    date.charCodeAt(7) === SPACE &&
    date.charCodeAt(11) === SPACE &&
    date.charCodeAt(16) === SPACE &&
    date.charCodeAt(19) === COLON &&
    date.charCodeAt(22) === COLON
  ) {
    day = readTwoDigits(date, 5);
    monthStart = 8;
    year = readTwoDigits(date, 12) * 100 + readTwoDigits(date, 14);
    timeStart = 17;
  } else if (date.length === 24 && ASCTIME_DATE.test(date)) {
    day =
      date.charCodeAt(8) === SPACE
        ? date.charCodeAt(9) - 48
        : readTwoDigits(date, 8);
    monthStart = 4;
    year = readTwoDigits(date, 20) * 100 + readTwoDigits(date, 22);
    timeStart = 11;
  } else if (date.length >= 30 && date.length <= 33 && RFC850_DATE.test(date)) {
    // The date and time after the weekday, comma, and space are fixed-width.
    const start = date.length - 22;
    day = readTwoDigits(date, start);
    monthStart = start + 3;
    year = readTwoDigits(date, start + 7);
    timeStart = start + 10;
    shortYear = true;
  } else {
    return NaN;
  }

  const month = monthNumber(readAsciiToken(date, monthStart));
  if (month < 0) return NaN;

  const hour = readTwoDigits(date, timeStart);
  const minute = readTwoDigits(date, timeStart + 3);
  const second = readTwoDigits(date, timeStart + 6);
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
    return NaN;
  }

  // Keep room for a leap second when ordering seconds within the day.
  const time = (hour * 60 + minute) * 61 + second;

  if (shortYear) {
    const now = new Date();
    const limit = now.getUTCFullYear() + 50;
    year = limit - ((limit - year) % 100);
    if (year === limit) {
      const withinYear = (month * 31 + day) * TICKS_PER_DAY + time;
      const limitWithinYear =
        (now.getUTCMonth() * 31 + now.getUTCDate()) * TICKS_PER_DAY +
        (now.getUTCHours() * 60 + now.getUTCMinutes()) * 61 +
        now.getUTCSeconds();
      if (withinYear > limitWithinYear) year -= 100;
    }
  }

  if (year < 1900) return NaN;

  // Reserve 31 day slots for each month to preserve chronological order.
  return ((year * 12 + month) * 31 + day) * TICKS_PER_DAY + time;
}

function readAsciiToken(date: string, offset: number): number {
  const first = date.charCodeAt(offset);
  const second = date.charCodeAt(offset + 1);
  const third = date.charCodeAt(offset + 2);
  if ((first | second | third) > 0x7f) return -1;
  // Pack three ASCII bytes and set the lowercase bit in each.
  return 0x202020 | (first << 16) | (second << 8) | third;
}

function isWeekday(token: number): boolean {
  switch (token) {
    case 0x73756e: // sun
    case 0x6d6f6e: // mon
    case 0x747565: // tue
    case 0x776564: // wed
    case 0x746875: // thu
    case 0x667269: // fri
    case 0x736174: // sat
      return true;
    default:
      return false;
  }
}

function monthNumber(token: number): number {
  switch (token) {
    case 0x6a616e: // jan
      return 0;
    case 0x666562: // feb
      return 1;
    case 0x6d6172: // mar
      return 2;
    case 0x617072: // apr
      return 3;
    case 0x6d6179: // may
      return 4;
    case 0x6a756e: // jun
      return 5;
    case 0x6a756c: // jul
      return 6;
    case 0x617567: // aug
      return 7;
    case 0x736570: // sep
      return 8;
    case 0x6f6374: // oct
      return 9;
    case 0x6e6f76: // nov
      return 10;
    case 0x646563: // dec
      return 11;
    default:
      return -1;
  }
}

function readTwoDigits(date: string, offset: number): number {
  const tens = date.charCodeAt(offset) - 48;
  const ones = date.charCodeAt(offset + 1) - 48;
  return tens >>> 0 <= 9 && ones >>> 0 <= 9 ? tens * 10 + ones : NaN;
}

function hasTag(field: string, tag: string, strong: boolean): boolean {
  const len = field.length;
  if (tag.startsWith("W/")) {
    if (strong) return false;
    tag = tag.slice(2);
  }

  let matched = false;
  let index = 0;

  while (index < len) {
    const code = field.charCodeAt(index);

    // Skip optional whitespace and empty list elements.
    if (code === HTAB || code === SPACE || code === COMMA) {
      index++;
      continue;
    }

    let skipMatch = false;
    if (code !== DOUBLE_QUOTE) {
      if (!field.startsWith('W/"', index)) return false;
      index += 2;
      skipMatch = strong;
    }

    const start = index;
    index = field.indexOf('"', start + 1) + 1;
    if (index === 0) return false;

    // Fast path optimized return for single tags.
    if (index === len) {
      return matched || (!skipMatch && field.slice(start) === tag);
    }

    // Continue validating list boundaries after a match.
    if (!matched && !skipMatch) {
      matched = index - start === tag.length && field.startsWith(tag, start);
    }

    while (index < len) {
      const separator = field.charCodeAt(index++);
      if (separator === COMMA) break;
      if (separator !== HTAB && separator !== SPACE) return false;
    }
  }

  return matched;
}
