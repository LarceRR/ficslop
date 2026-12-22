import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFicbookReadPath,
  normalizeFicId,
  parseFicbookReadPath,
  parseFicbookChapterLink
} from "../src/ficbook-routing.js";

test("accepts legacy numeric story IDs", () => {
  assert.equal(normalizeFicId("3865113"), "3865113");
  assert.deepEqual(
    parseFicbookReadPath("/readfic/3865113"),
    { ficId: "3865113", chapterId: null }
  );
});

test("accepts UUID story IDs without format-specific branching", () => {
  const uuid = "018d88a3-8c1a-749a-ac7d-a9dcf009c342";

  assert.equal(normalizeFicId(uuid), uuid);
  assert.deepEqual(
    parseFicbookReadPath("/readfic/" + uuid),
    { ficId: uuid, chapterId: null }
  );
  assert.equal(buildFicbookReadPath(uuid), "/readfic/" + uuid);
});

test("parses opaque story and chapter identifiers", () => {
  const id = "legacy_key-01";
  const chapterId = "part-018d88a3-8c1a-749a-ac7d-a9dcf009c342";
  assert.deepEqual(
    parseFicbookReadPath("/readfic/" + id + "/" + chapterId),
    { ficId: id, chapterId }
  );
});

test("decodes URL-encoded IDs and builds safe story paths", () => {
  assert.deepEqual(
    parseFicbookReadPath("/readfic/work%20id"),
    { ficId: "work id", chapterId: null }
  );
  assert.equal(buildFicbookReadPath("work id"), "/readfic/work%20id");
});

test("rejects malformed or structurally unsafe paths", () => {
  assert.equal(parseFicbookReadPath("/randomfic"), null);
  assert.equal(parseFicbookReadPath("/readfic/"), null);
  assert.equal(parseFicbookReadPath("/readfic/id/part/extra"), null);
  assert.equal(parseFicbookReadPath("/readfic/%2Fetc%2Fpasswd"), null);
  assert.equal(normalizeFicId(".."), null);
  assert.equal(normalizeFicId(""), null);
});

test("parses the actual Ficbook part-link markup", () => {
  const ficId = "019df1fa-7166-7c73-bc91-4f303fc0aab3";

  assert.deepEqual(
    parseFicbookChapterLink(
      "https://ficbook.net/readfic/" + ficId + "/41905063#part_content",
      "part-link ",
      ficId
    ),
    {
      ficId,
      chapterId: "41905063",
      url: "/readfic/" + ficId + "/41905063"
    }
  );
});

test("does not mistake the comments route for a chapter", () => {
  const ficId = "019df1fa-7166-7c73-bc91-4f303fc0aab3";

  assert.equal(
    parseFicbookChapterLink(
      "https://ficbook.net/readfic/" + ficId + "/comments",
      "comments-link",
      ficId
    ),
    null
  );
});

test("chapter ID format is not restricted when the anchor is a part-link", () => {
  const ficId = "019df1fa-7166-7c73-bc91-4f303fc0aab3";
  const chapterId = "part-018d88a3-8c1a-749a-ac7d-a9dcf009c342";

  assert.equal(
    parseFicbookChapterLink(
      "https://ficbook.net/readfic/" + ficId + "/" + chapterId,
      "part-link",
      ficId
    )?.chapterId,
    chapterId
  );
});
