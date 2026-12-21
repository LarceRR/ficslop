import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeChapterText,
  selectChapterContent
} from "../src/ficbook-content.js";

test("prefers Ficbook's chapter body over its metadata wrapper", () => {
  const selected = selectChapterContent([
    {
      selector: "#part_content",
      text: "Title\nSettings\nAuthor\n" + "Story paragraph. ".repeat(120),
      paragraphCount: 18
    },
    {
      selector: "#content",
      text: "Story paragraph. ".repeat(115),
      paragraphCount: 17
    }
  ]);

  assert.equal(selected.selector, "#content");
  assert.doesNotMatch(selected.text, /Settings|Author/);
});

test("tries the next selector when a preferred container has no usable text", () => {
  const selected = selectChapterContent([
    { selector: "#content", text: "   \n\t  ", paragraphCount: 0 },
    { selector: '[itemprop="articleBody"]', text: "A short, complete story.", paragraphCount: 1 }
  ]);

  assert.equal(selected.selector, '[itemprop="articleBody"]');
  assert.equal(selected.text, "A short, complete story.");
});

test("chooses the richer match when a selector finds multiple containers", () => {
  const selected = selectChapterContent([
    { selector: ".chapter-content", text: "Intro only.", paragraphCount: 1 },
    { selector: ".chapter-content", text: "A full chapter. ".repeat(80), paragraphCount: 12 }
  ]);

  assert.match(selected.text, /A full chapter/);
});

test("normalizes whitespace without flattening paragraphs", () => {
  assert.equal(
    normalizeChapterText("  First   line  \r\n\r\n\r\nSecond\u00a0line "),
    "First line\n\nSecond line"
  );
});

test("returns null when no candidate contains chapter text", () => {
  assert.equal(selectChapterContent([
    { selector: "#content", text: "Promo", paragraphCount: 0 },
    { selector: "#part_content", text: " ", paragraphCount: 0 }
  ]), null);
});
