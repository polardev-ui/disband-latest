import { NextResponse } from "next/server";
import { exportAccount } from "@/lib/account-export.server";
import { persistentRateLimited } from "@/lib/auth-guard";
import { getRouteUser, getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Downloads the signed-in person's data as one JSON file. Accounts with
 * two-step sign-in need it completed (getRouteUser refuses otherwise).
 */
export async function GET(request: Request) {
  const user = await getRouteUser(request);
  if (!user) return NextResponse.json({ error: "Sign in to export your data." }, { status: 401 });

  const service = getServiceSupabase();
  if (!service) return NextResponse.json({ error: "Exports aren't available right now. Try again later." }, { status: 503 });

  if (await persistentRateLimited(service, `account-export:${user.id}`, 10, 3600)) {
    return NextResponse.json({ error: "You've exported your data several times already. Try again in an hour." }, { status: 429 });
  }

  const parts = exportAccount(service, user);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await parts.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (err) {
        // Breaks the download off, so the page reports it instead of saving half a file.
        console.error("[account/export]", err);
        controller.error(err);
      }
    },
    async cancel() {
      await parts.return(undefined);
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="disband-data.json"',
      "Cache-Control": "no-store",
    },
  });
}
