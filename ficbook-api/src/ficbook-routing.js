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
 * Ficbook work identifiers are opaque, but part links use a numeric part
 * index. Keep this check scoped to the chapter segment only.
 */
export function isFicbookChapterId(value) {
  return /^\\d+$/.test(String(value ?? ""));
}
