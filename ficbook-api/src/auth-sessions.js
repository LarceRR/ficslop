import { createHash, randomBytes } from "node:crypto";

const TTL_MS = 15 * 60 * 1000;
const sessions = new Map();

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createAuthSession() {
  const now = Date.now();

  for (const [hash, session] of sessions.entries()) {
    if (session.expiresAt <= now) sessions.delete(hash);
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + TTL_MS;

  sessions.set(hashToken(token), { expiresAt });

  const baseUrl = (
    process.env.PUBLIC_BASE_URL || "http://127.0.0.1:3000"
  ).replace(/\/+$/, "");

  return {
    url: `${baseUrl}/auth/session/${token}`,
    statusUrl: `${baseUrl}/api/v1/auth/session-status?token=${encodeURIComponent(token)}`,
    expiresIn: Math.floor(TTL_MS / 1000),
    expiresAt: new Date(expiresAt).toISOString()
  };
}

export function getAuthSession(token) {
  if (
    typeof token !== "string" ||
    !/^[A-Za-z0-9_-]{40,50}$/.test(token)
  ) {
    return null;
  }

  const hash = hashToken(token);
  const session = sessions.get(hash);

  if (!session) return null;

  if (session.expiresAt <= Date.now()) {
    sessions.delete(hash);
    return null;
  }

  return {
    expiresAt: new Date(session.expiresAt).toISOString(),
    remainingSeconds: Math.ceil((session.expiresAt - Date.now()) / 1000)
  };
}

export function validateAuthSession(token) {
  return getAuthSession(token) !== null;
}

export function revokeAuthSession(token) {
  if (typeof token !== "string") return false;
  return sessions.delete(hashToken(token));
}