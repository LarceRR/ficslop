import test from "node:test";
import assert from "node:assert/strict";
import { extractNumericFicId } from "../src/ficbook-routing.js";

test("extracts numeric Ficbook story IDs", () => {
  assert.equal(extractNumericFicId("/readfic/3865113"), "3865113");
  assert.equal(extractNumericFicId("/readfic/1/"), "1");
});

test("rejects UUID routes returned by a failed random selection", () => {
  assert.equal(
    extractNumericFicId("/readfic/018d88a3-8c1a-749a-ac7d-a9dcf009c342"),
    null
  );
});

test("rejects chapter paths and unrelated routes", () => {
  assert.equal(extractNumericFicId("/readfic/3865113/2"), null);
  assert.equal(extractNumericFicId("/randomfic"), null);
  assert.equal(extractNumericFicId("/authors/123"), null);
});
