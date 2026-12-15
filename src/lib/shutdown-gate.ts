import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const ANNOUNCEMENT = "/shutdown";

/** Signing in, which is only good for exporting your data now. */
const OPEN_PAGES = new Set(["/login", "/reset-password", "/authorize-ip", "/robots.txt", "/manifest.webmanifest"]);

/**
 * The API routes that still answer. Nothing here lets anyone use Disband: it
 * lets people sign in to export their data, stop paying, delete their account
 * and leave the mailing list, keeps Stripe's records and the promised
 * deletions running, and tells tabs left open to reload (which lands them on
 * the announcement).
 */
const OPEN_API = new Set([
  "/api/auth/login-check",
  "/api/auth/ip-check",
  "/api/auth/authorize-ip",
  "/api/auth/passkey/status",
  "/api/auth/passkey/verify",
  "/api/account/export",
  "/api/account/delete",
  "/api/account/cancel-deletion",
  "/api/version",
  "/api/stripe/webhook",
  "/api/stripe/cancel",
  "/api/stripe/portal",
  "/api/email/unsubscribe",
  "/api/cron/account-purge",
  "/api/cron/anon-purge",
]);

/** The response for a request to the closed site, or null for an API route that still works. */
export function shutdownResponse(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (OPEN_API.has(pathname)) return null;
  if (OPEN_PAGES.has(pathname)) return NextResponse.next();

  if (pathname === "/") return NextResponse.rewrite(new URL(ANNOUNCEMENT, request.url));

  // Apps, bots and webhooks can't show a page, so they get an answer they can
  // read. Someone opening an API link in a browser still gets the page.
  const wantsPage = request.headers.get("accept")?.includes("text/html") ?? false;
  if (pathname.startsWith("/api/") && !wantsPage) {
    return NextResponse.json(
      { error: "Disband has shut down." },
      { status: 410, headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } },
    );
  }

  // Not a permanent redirect: browsers would remember it even if the site reopened.
  // 303 so a submitted form arrives as a plain page view.
  const get = request.method === "GET" || request.method === "HEAD";
  return NextResponse.redirect(new URL("/", request.url), get ? 307 : 303);
}
