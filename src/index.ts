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

export interface RequestHeaders {
  "if-modified-since"?: string | readonly string[] | undefined;
  "if-none-match"?: string | readonly string[] | undefined;
}

export interface ResponseHeaders {
  getHeader(name: string): string | string[] | number | undefined;
}

/**
 * Check freshness of the response using request and response headers.
 */
export function fresh(
  reqHeaders: RequestHeaders,
  res: ResponseHeaders,
): boolean {
  const noneMatchHeader = reqHeaders["if-none-match"];
  const noneMatch =
    typeof noneMatchHeader === "object"
      ? noneMatchHeader.join(", ")
      : noneMatchHeader;

  if (noneMatch !== undefined) {
    if (!noneMatch) return false;
    if (noneMatch === "*") return true;

    const etag = singleHeader(res.getHeader("etag"));
    if (typeof etag === "string") return hasTag(noneMatch, etag);
    return false;
  }

  const modifiedSince = singleHeader(reqHeaders["if-modified-since"]);
  if (!modifiedSince) return false;

  const lastModified = singleHeader(res.getHeader("last-modified"));
  return (
    !!lastModified &&
    parseHttpDate(lastModified) <= parseHttpDate(modifiedSince)
  );
}

function singleHeader(
  value: string | readonly string[] | number | undefined,
): string | number | undefined {
  if (typeof value !== "object") return value;
  if (value?.length === 1) return value[0];
}

/**
 * Parse an HTTP date into a timestamp.
 */
function parseHttpDate(date: string | number): number {
  const timestamp = Date.parse(date as string);

  // Guard against libraries that patch Date.parse to return a Date.
  return typeof timestamp === "number" ? timestamp : NaN;
}

function hasTag(field: string, etag: string): boolean {
  const len = field.length;
  const tag = etag.startsWith("W/") ? etag.slice(2) : etag;

  let matched = false;
  let index = 0;

  while (index < len) {
    const code = field.charCodeAt(index);

    // Skip optional whitespace and empty list elements.
    if (code === HTAB || code === SPACE || code === COMMA) {
      index++;
      continue;
    }

    if (code !== DOUBLE_QUOTE) {
      if (!field.startsWith('W/"', index)) return false;
      index += 2;
    }

    const start = index;
    index = field.indexOf('"', start + 1) + 1;
    if (index === 0) return false;

    // Fast path optimized return for single tags.
    if (index === len) return matched || field.slice(start) === tag;

    // Continue validating list boundaries after a match.
    if (!matched) {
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
