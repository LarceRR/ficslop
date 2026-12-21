const SELECTOR_PRIORITY = new Map([
  ["#content", 1000],
  ['[itemprop="articleBody"]', 950],
  [".js-part-text", 900],
  [".part_text", 850],
  ["#chapter-content", 760],
  [".chapter-content", 750],
  [".chapter-text", 740],
  [".text-content", 730],
  [".fanfic-text", 720],
  [".part-content", 710],
  ["article .text", 680],
  [".content .text", 660],
  [".chapter .text", 640],
  ["#part_content", 100]
]);

export const CHAPTER_CONTENT_SELECTORS = Object.freeze([
  "#content",
  '[itemprop="articleBody"]',
  ".js-part-text",
  ".part_text",
  "#chapter-content",
  ".chapter-content",
  ".chapter-text",
  ".text-content",
  ".fanfic-text",
  ".part-content",
  "article .text",
  ".content .text",
  ".chapter .text",
  "#part_content"
]);

export const CHAPTER_NOISE_SELECTORS = Object.freeze([
  "script",
  "style",
  "noscript",
  "button",
  "nav",
  "footer",
  "aside",
  ".fanfic-text-promo",
  ".js-promo-fanfic",
  ".js-text-insert",
  ".chapter-info",
  ".title-area",
  ".fanfic-hat",
  ".fanfic-badges",
  ".text-settings",
  ".chapter-navigation",
  ".share-buttons",
  ".comments",
  ".comments-list",
  ".advertisement",
  "[data-ad]"
]);

export function normalizeChapterText(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(line => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function selectChapterContent(candidates) {
  if (!Array.isArray(candidates)) return null;

  let best = null;

  for (const candidate of candidates) {
    const text = normalizeChapterText(candidate?.text);
    if (text.length < 10) continue;

    const paragraphCount = Number.isFinite(candidate.paragraphCount)
      ? Math.max(0, candidate.paragraphCount)
      : 0;
    const linkTextLength = Number.isFinite(candidate.linkTextLength)
      ? Math.max(0, candidate.linkTextLength)
      : 0;

    const priority = SELECTOR_PRIORITY.get(candidate.selector) ?? 0;
    const paragraphScore = Math.min(paragraphCount, 50) * 2;
    const lengthScore = Math.min(text.length, 50000) / 1000;
    const linkRatio = linkTextLength / Math.max(text.length, 1);
    const linkPenalty = Math.max(0, linkRatio - 0.25) * 100;
    const score = priority + paragraphScore + lengthScore - linkPenalty;

    if (!best || score > best.score) {
      best = { selector: candidate.selector, text, score };
    }
  }

  return best;
}
