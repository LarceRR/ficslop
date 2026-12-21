import { lstat, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

/**
 * Remove Chromium's persistent-profile singleton artifacts only when no
 * local Chrome/Chromium process is using this exact user-data directory.
 *
 * The Ficbook API mounts this profile through one exclusive local Docker
 * named volume. If another local process is actively using the profile,
 * startup fails closed instead of risking profile corruption.
 */
export async function recoverChromeProfile(profileDir, options = {}) {
  const procRoot = options.procRoot ?? "/proc";
  const profilePath = path.resolve(profileDir);
  const processEntries = await readdir(procRoot, {
    withFileTypes: true
  });

  const activeProcesses = [];

  for (const entry of processEntries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) {
      continue;
    }

    const processId = Number(entry.name);
    let commandLine;

    try {
      commandLine = await readFile(
        path.join(procRoot, entry.name, "cmdline"),
        "utf8"
      );
    } catch (error) {
      // A process may exit between readdir() and readFile().
      if (error.code === "ENOENT" || error.code === "ESRCH") {
        continue;
      }

      // Fail closed: never delete profile locks if process inspection is
      // incomplete and we cannot rule out a live Chrome process.
      throw new Error(
        `Could not inspect process ${processId} before recovering the Chrome profile`,
        { cause: error }
      );
    }

    const args = commandLine.split("\0").filter(Boolean);
    const executable = path.basename(args[0] ?? "");

    if (!/(?:chrome|chromium)/i.test(executable)) {
      continue;
    }

    let processProfile = null;

    for (let index = 0; index < args.length; index += 1) {
      const argument = args[index];

      if (argument === "--user-data-dir" && args[index + 1]) {
        processProfile = path.resolve(args[index + 1]);
        break;
      }

      if (argument.startsWith("--user-data-dir=")) {
        processProfile = path.resolve(
          argument.slice("--user-data-dir=".length)
        );
        break;
      }
    }

    if (processProfile === profilePath) {
      activeProcesses.push(processId);
    }
  }

  if (activeProcesses.length > 0) {
    throw new Error(
      `Chrome profile is already in use by local process(es): ${activeProcesses.join(", ")}. ` +
      "Refusing to remove SingletonLock, SingletonCookie or SingletonSocket."
    );
  }

  const singletonArtifacts = [
    "SingletonLock",
    "SingletonCookie",
    "SingletonSocket"
  ];

  const removed = [];

  for (const name of singletonArtifacts) {
    const artifactPath = path.join(profilePath, name);

    try {
      await lstat(artifactPath);
    } catch (error) {
      if (error.code === "ENOENT") {
        continue;
      }

      throw new Error(
        `Could not inspect Chrome profile artifact: ${name}`,
        { cause: error }
      );
    }

    try {
      await rm(artifactPath, {
        recursive: true,
        force: true
      });
      removed.push(name);
    } catch (error) {
      throw new Error(
        `Could not remove stale Chrome profile artifact: ${name}`,
        { cause: error }
      );
    }
  }

  return removed;
}
