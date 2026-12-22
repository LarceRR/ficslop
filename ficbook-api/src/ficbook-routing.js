/**
 * Parse Ficbook story and chapter URLs without assuming an ID format.
 *
 * Story IDs may be legacy numeric values or newer opaque values such as UUIDs.
 * We only validate that the value occupies one safe URL path segment. Whether
 * it is a real work is validated against the loaded Ficbook page.
 */
function isSafePathSegment(value) {
  return Boolean(
    value &&
    value !== "." &&
    value !== ".." &&
    !/[\\/?#\u0000-\u001f\u007f]/.test(value)
  );
}

function decodePathSegment(value) {
  let decoded;

  try {
    decoded = decodeURIComponent(String(value ?? ""));
  } catch {
    return null;
  }

  return isSafePathSegment(decoded) ? decoded : null;
}

export function normalizeFicId(value) {
  return decodePathSegment(String(value ?? "").trim());
}

export function parseFicbookReadPath(pathname) {
  const match = String(pathname ?? "").match(
    /^\/readfic\/([^/]+)(?:\/([^/]+))?\/?$/
  );

  if (!match) return null;

  const ficId = decodePathSegment(match[1]);
  const chapterId = match[2] === undefined
    ? null
    : decodePathSegment(match[2]);

  if (!ficId || (match[2] !== undefined && !chapterId)) {
    return null;
  }

  return { ficId, chapterId };
}

export function buildFicbookReadPath(ficId) {
  const normalizedId = String(ficId ?? "").trim();

  if (!isSafePathSegment(normalizedId)) {
    throw new TypeError("Invalid Ficbook story ID path segment");
  }

  return "/readfic/" + encodeURIComponent(normalizedId);
}


/**
 * Recognize an actual chapter link from Ficbook's markup.
 * Work and chapter identifiers are treated as opaque path segments.
 * The semantic "part-link" class distinguishes chapters from /comments and
 * other routes below a work page.
 */
export function parseFicbookChapterLink(
  href,
  className,
  ficId,
  baseUrl = "https://ficbook.net"
) {
  const classes = String(className ?? "").split(/\\s+/).filter(Boolean);

  if (!classes.includes("part-link")) {
    return null;
  }

  let url;

  try {
    url = new URL(String(href ?? ""), baseUrl);
  } catch {
    return null;
  }

  if (
    url.protocol !== "https:" ||
    (
      url.hostname !== "ficbook.net" &&
      !url.hostname.endsWith(".ficbook.net")
    )
  ) {
    return null;
  }

  const route = parseFicbookReadPath(url.pathname);

  if (
    !route ||
    route.ficId !== String(ficId) ||
    route.chapterId === null
  ) {
    return null;
  }

  return {
    ficId: route.ficId,
    chapterId: route.chapterId,
    url: url.pathname
  };
}
