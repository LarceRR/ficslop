import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFicMetadata,
  parseFicbookSize
} from "../src/ficbook-metadata.js";

test("parses page and declared word counts from Ficbook size", () => {
  assert.deepEqual(
    parseFicbookSize("3 страницы, 952 слова, 1 часть"),
    {
      pageCount: 3,
      declaredWordCount: 952
    }
  );
});

test("parses grouped counts and non-breaking spaces", () => {
  assert.deepEqual(
    parseFicbookSize("10 страниц, 3 553 слова, 5 частей"),
    {
      pageCount: 10,
      declaredWordCount: 3553
    }
  );
});

test("returns null when Ficbook does not expose a count", () => {
  assert.deepEqual(
    parseFicbookSize("Мини"),
    {
      pageCount: null,
      declaredWordCount: null
    }
  );
});

test("builds metadata without exposing chapter content", () => {
  const metadata = buildFicMetadata({
    id: "3865113",
    title: "Заметался пожар голубой",
    author: "craclin87",
    fandoms: ["Гарри Поттер"],
    pairings: "Драко/Гермиона",
    description: "Короткое описание",
    size: "3 страницы, 952 слова, 1 часть",
    sizeCategory: "Мини",
    tags: ["AU"],
    genre: "Джен",
    rating: "G",
    status: "Завершён",
    fullText: "must not leak",
    chapters: [{ text: "must not leak" }]
  }, {
    url: "https://ficbook.net/readfic/3865113",
    chapterCount: 1
  });

  assert.deepEqual(metadata, {
    id: "3865113",
    title: "Заметался пожар голубой",
    author: "craclin87",
    fandoms: ["Гарри Поттер"],
    pairings: "Драко/Гермиона",
    description: "Короткое описание",
    size: "3 страницы, 952 слова, 1 часть",
    sizeCategory: "Мини",
    pageCount: 3,
    declaredWordCount: 952,
    chapterCount: 1,
    tags: ["AU"],
    genre: "Джен",
    rating: "G",
    status: "Завершён",
    url: "https://ficbook.net/readfic/3865113"
  });

  assert.equal("fullText" in metadata, false);
  assert.equal("chapters" in metadata, false);
  assert.equal("totalWords" in metadata, false);
});
