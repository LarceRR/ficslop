import test from "node:test";
import assert from "node:assert/strict";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recoverChromeProfile } from "../src/chrome-profile.js";

async function createFixture(t) {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "ficbook-chrome-profile-")
  );
  const profileDir = path.join(root, "profile");
  const procRoot = path.join(root, "proc");

  await mkdir(profileDir, { recursive: true });
  await mkdir(procRoot, { recursive: true });

  t.after(() => rm(root, { recursive: true, force: true }));

  return { root, profileDir, procRoot };
}

async function createProcess(procRoot, pid, commandLine) {
  const processDir = path.join(procRoot, String(pid));

  await mkdir(processDir, { recursive: true });
  await writeFile(
    path.join(processDir, "cmdline"),
    commandLine
  );
}

test("removes stale Chrome singleton artifacts when no process owns the profile", async t => {
  const { profileDir, procRoot } = await createFixture(t);
  const artifactNames = [
    "SingletonLock",
    "SingletonCookie",
    "SingletonSocket"
  ];

  for (const name of artifactNames) {
    await writeFile(path.join(profileDir, name), "stale");
  }

  await writeFile(
    path.join(profileDir, "Preferences"),
    "{\"keep\":true}"
  );

  const removed = await recoverChromeProfile(profileDir, {
    procRoot
  });

  assert.deepEqual(removed, artifactNames);

  for (const name of artifactNames) {
    await assert.rejects(
      access(path.join(profileDir, name)),
      { code: "ENOENT" }
    );
  }

  assert.equal(
    await readFile(path.join(profileDir, "Preferences"), "utf8"),
    "{\"keep\":true}"
  );
});

test("does not remove profile locks while Chrome is using the same profile", async t => {
  const { profileDir, procRoot } = await createFixture(t);
  const lockPath = path.join(profileDir, "SingletonLock");

  await writeFile(lockPath, "active");
  await createProcess(
    procRoot,
    79,
    `/usr/bin/google-chrome\0--user-data-dir=${profileDir}\0--no-first-run\0`
  );

  await assert.rejects(
    recoverChromeProfile(profileDir, { procRoot }),
    /already in use by local process\(es\): 79/
  );

  assert.equal(await readFile(lockPath, "utf8"), "active");
});

test("ignores Chrome processes that use a different profile", async t => {
  const { profileDir, procRoot, root } = await createFixture(t);
  const lockPath = path.join(profileDir, "SingletonLock");

  await writeFile(lockPath, "stale");
  await createProcess(
    procRoot,
    81,
    `/usr/bin/chromium\0--user-data-dir=${path.join(root, "other-profile")}\0`
  );

  const removed = await recoverChromeProfile(profileDir, {
    procRoot
  });

  assert.deepEqual(removed, ["SingletonLock"]);
  await assert.rejects(access(lockPath), { code: "ENOENT" });
});
