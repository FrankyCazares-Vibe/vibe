/**
 * A JSON request sent by a page on this same site. For routes that start or
 * hand back a session: the browser adds Origin to every POST, and a page on
 * another site can't change it.
 */
export function isSameOriginJson(req: Request): boolean {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return false;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host.split(",")[0].trim();
  } catch {
    return false;
  }
}
