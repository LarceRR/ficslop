export function parseFicbookSize(size) {
  const value = String(size ?? "").replace(/\u00a0/g, " ");

  const extractCount = pattern => {
    const match = value.match(pattern);

    if (!match) return null;

    const count = Number(match[1].replace(/\D/g, ""));

    return Number.isSafeInteger(count) ? count : null;
  };

  return {
    pageCount: extractCount(
      /([\d][\d ]*)\s+страниц(?:а|ы)?/i
    ),
    declaredWordCount: extractCount(
      /([\d][\d ]*)\s+слов(?:о|а)?/i
    )
  };
}

/**
 * Public metadata contract for GET /api/v1/fanfics/random.
 * Keep this allowlist free of chapter bodies and internal parser fields.
 */
export function buildFicMetadata(details, { url, chapterCount }) {
  const size = parseFicbookSize(details.size);

  return {
    id: details.id,
    title: details.title,
    author: details.author ?? null,
    fandoms: Array.isArray(details.fandoms) ? details.fandoms : [],
    pairings: details.pairings ?? null,
    description: details.description ?? null,
    size: details.size ?? null,
    sizeCategory: details.sizeCategory ?? null,
    pageCount: size.pageCount,
    declaredWordCount: size.declaredWordCount,
    chapterCount,
    tags: Array.isArray(details.tags) ? details.tags : [],
    genre: details.genre ?? null,
    rating: details.rating ?? null,
    status: details.status ?? null,
    url
  };
}
