/**
 * Ficbook story IDs are numeric. A random-route destination containing a UUID
 * is not a valid story URL and must be treated as a failed random selection.
 */
export function extractNumericFicId(pathname) {
  const match = String(pathname ?? "").match(/^\/readfic\/(\d+)\/?$/);
  return match?.[1] ?? null;
}
