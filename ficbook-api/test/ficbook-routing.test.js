import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFicbookReadPath,
  normalizeFicId,
  parseFicbookReadPath,
  isFicbookChapterId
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
  assert.equal(
    buildFicbookReadPath(uuid),
    "/readfic/" + uuid
  );
});

test("parses chapter routes while keeping story IDs opaque", () => {
  const id = "legacy_key-01";
  const chapterId = "part-018d88a3-8c1a-749a-ac7d-a9dcf009c342";
  assert.deepEqual(
    parseFicbookReadPath("/readfic/" + id + "/" + chapterId),
    { ficId: id, chapterId }
  );
  assert.equal(isFicbookChapterId(chapterId), false);
});

test("decodes URL-encoded IDs and builds safe story paths", () => {
  assert.deepEqual(
    parseFicbookReadPath("/readfic/work%20id"),
    { ficId: "work id", chapterId: null }
  );
  assert.equal(
    buildFicbookReadPath("work id"),
    "/readfic/work%20id"
  );
});

test("rejects malformed or structurally unsafe paths", () => {
  assert.equal(parseFicbookReadPath("/randomfic"), null);
  assert.equal(parseFicbookReadPath("/readfic/"), null);
  assert.equal(parseFicbookReadPath("/readfic/id/part/extra"), null);
  assert.equal(parseFicbookReadPath("/readfic/%2Fetc%2Fpasswd"), null);
  assert.equal(normalizeFicId(".."), null);
  assert.equal(normalizeFicId(""), null);
});

test("does not mistake the comments route for a chapter", () => {
  const route = parseFicbookReadPath(
    "/readfic/018d88a3-8c1a-749a-ac7d-a9dcf009c342/comments"
  );

  assert.equal(route.ficId, "018d88a3-8c1a-749a-ac7d-a9dcf009c342");
  assert.equal(isFicbookChapterId(route.chapterId), false);
});

test("accepts numeric chapter indexes with opaque work IDs", () => {
  const route = parseFicbookReadPath(
    "/readfic/018d88a3-8c1a-749a-ac7d-a9dcf009c342/3"
  );

  assert.equal(isFicbookChapterId(route.chapterId), true);
});

test("accepts Ficbook's actual UUID work URL and numeric chapter href", () => {
  const route = parseFicbookReadPath(
    "/readfic/019df1fa-7166-7c73-bc91-4f303fc0aab3/41905063"
  );

  assert.deepEqual(route, {
    ficId: "019df1fa-7166-7c73-bc91-4f303fc0aab3",
    chapterId: "41905063"
  });
  assert.equal(isFicbookChapterId(route.chapterId), true);
  assert.equal(
    isFicbookChapterId(
      parseFicbookReadPath(
        "/readfic/019df1fa-7166-7c73-bc91-4f303fc0aab3/comments"
      ).chapterId
    ),
    false
  );
});
