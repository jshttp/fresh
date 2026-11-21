/*!
 * fresh
 * Copyright(c) 2012 TJ Holowaychuk
 * Copyright(c) 2016-2017 Douglas Christopher Wilson
 * MIT Licensed
 */

const CACHE_CONTROL_NO_CACHE_REGEXP = /(?:^|,)\s*?no-cache\s*?(?:,|$)/i;

export interface RequestHeaders {
  "cache-control"?: string | undefined;
  "if-modified-since"?: string | undefined;
  "if-none-match"?: string | undefined;
  [name: string]: string | string[] | undefined;
}

export type ResponseHeaders = Record<
  string,
  string | string[] | number | undefined
>;

/**
 * Check freshness of the response using request and response headers.
 */
export function fresh(
  reqHeaders: RequestHeaders,
  resHeaders: ResponseHeaders,
): boolean {
  const modifiedSince = reqHeaders["if-modified-since"];
  const noneMatch = reqHeaders["if-none-match"];

  // unconditional request
  if (!modifiedSince && !noneMatch) {
    return false;
  }

  // Always return stale when Cache-Control: no-cache
  // to support end-to-end reload requests
  // https://tools.ietf.org/html/rfc2616#section-14.9.4
  const cacheControl = reqHeaders["cache-control"];
  if (cacheControl && CACHE_CONTROL_NO_CACHE_REGEXP.test(cacheControl)) {
    return false;
  }

  // if-none-match takes precedence over if-modified-since
  if (noneMatch) {
    if (noneMatch === "*") {
      return true;
    }
    const etag = resHeaders.etag;

    if (!etag) {
      return false;
    }

    const matches = parseTokenList(noneMatch);
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      if (match === etag || match === "W/" + etag || "W/" + match === etag) {
        return true;
      }
    }

    return false;
  }

  // If-Modified-Since is the only remaining condition.
  const lastModified = resHeaders["last-modified"];
  return (
    !!modifiedSince &&
    !!lastModified &&
    parseHttpDate(lastModified) <= parseHttpDate(modifiedSince)
  );
}

/**
 * Parse an HTTP date into a timestamp.
 */
function parseHttpDate(date: string | string[] | number): number {
  // Date.parse coerces outgoing header values to strings at runtime.
  const timestamp = Date.parse(date as string);

  // Guard against libraries that patch Date.parse to return a Date.
  return typeof timestamp === "number" ? timestamp : NaN;
}

/**
 * Parse an HTTP entity-tag list.
 */
function parseTokenList(str: string): string[] {
  let end = 0;
  const list: string[] = [];
  let start = 0;
  let inQuotes = false;

  // gather tokens
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);

    // RFC 9110 allows commas inside quoted entity-tags.
    if (code === 0x22 /* " */) {
      inQuotes = !inQuotes;
      end = i + 1;
      continue;
    }

    if (inQuotes) {
      end = i + 1;
      continue;
    }

    switch (code) {
      case 0x09: /* HTAB */
      case 0x20 /*   */:
        if (start === end) {
          start = end = i + 1;
        }
        break;
      case 0x2c /* , */:
        list.push(str.substring(start, end));
        start = end = i + 1;
        break;
      default:
        end = i + 1;
        break;
    }
  }

  // final token
  list.push(str.substring(start, end));

  return list;
}
