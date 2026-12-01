/** Match the public request origin even when the framework normalizes the request URL. */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;

  const scheme = req.headers.get("x-forwarded-proto") ??
    new URL(req.url).protocol.slice(0, -1);

  try {
    return new URL(origin).origin === new URL(scheme + "://" + host).origin;
  } catch {
    return false;
  }
}

export function isLocalDemo(req: Request): boolean {
  if (process.env.NODE_ENV !== "development") return false;

  const host = req.headers.get("host") ?? "";

  return /^(?:localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i.test(host);
}
