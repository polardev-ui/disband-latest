import { NextResponse } from "next/server";
import { getRouteUser, getServiceSupabase } from "@/lib/supabase/server";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { LITE_MONTHLY_GRANT, MONTHLY_GRANT, monthStartIso } from "@/lib/catalysts";
import { GRANTING_STATUSES, normalizePlan, type SubscriptionPlan } from "@/lib/subscription";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AllocateGrantResult =
  | { ok: true; id: string; used: number; grant: number }
  | { ok: false; error?: string; code?: string; status?: number };

/**
 * Spend one monthly Catalyst grant on a server.
 *
 * Allocation runs through the atomic `allocate_catalyst_grant` Postgres RPC
 * (serialized via `pg_advisory_xact_lock`, verifying server membership,
 * `suspended_at IS NULL`, effective plan, and monthly grant quota).
 */
export async function POST(req: Request) {
  try {
    const user = await getRouteUser(req);
    if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const { server_id } = (await req.json()) as { server_id?: unknown };
    if (typeof server_id !== "string" || !UUID_RE.test(server_id)) {
      return NextResponse.json({ error: "Pick a space." }, { status: 400 });
    }
    const serverId = server_id;

    const limit = rateLimit(`catalyst:allocate:${user.id}`, 20, 60_000);
    if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

    const admin = getServiceSupabase();
    if (!admin) {
      return NextResponse.json({ error: "Billing service unavailable." }, { status: 500 });
    }

    const { data, error } = await admin.rpc("allocate_catalyst_grant", {
      p_user_id: user.id,
      p_server_id: serverId,
    });
    if (error && isMissingFunction(error)) {
      // Migration 0309 not applied yet: the old checks, one request at a time.
      return legacyAllocate(admin, user.id, serverId);
    }
    if (error) {
      console.error("allocate_catalyst_grant RPC failed", error);
      return NextResponse.json({ error: "Could not add catalyst." }, { status: 500 });
    }

    const result = data as AllocateGrantResult | null;
    if (!result || !result.ok) {
      const status =
        typeof result?.status === "number" && result.status >= 400 && result.status < 600
          ? result.status
          : 403;
      return NextResponse.json(
        {
          error: result?.error ?? "Could not add catalyst.",
          ...(result?.code ? { code: result.code } : {}),
        },
        { status },
      );
    }

    return NextResponse.json({
      ok: true,
      id: result.id,
      remaining: Math.max(0, result.grant - result.used),
    });
  } catch (err) {
    console.error("catalyst allocate failed", err);
    return NextResponse.json({ error: "Could not add catalyst." }, { status: 500 });
  }
}

function isMissingFunction(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883" || /allocate_catalyst_grant/.test(error.message ?? "");
}

type Service = NonNullable<ReturnType<typeof getServiceSupabase>>;

function effectivePlan(
  sub: { plan: string | null; status: string | null } | null,
  gifts: Array<{ plan: string | null; expires_at: string | null }> | null,
): SubscriptionPlan {
  const plans: SubscriptionPlan[] = [];
  if (sub && sub.status && GRANTING_STATUSES.has(sub.status)) plans.push(normalizePlan(sub.plan));
  const now = Date.now();
  for (const g of gifts ?? []) {
    if (!g.expires_at || new Date(g.expires_at).getTime() > now) plans.push(normalizePlan(g.plan));
  }
  if (plans.includes("aero")) return "aero";
  if (plans.includes("lite")) return "lite";
  return "free";
}

/** The pre-0309 path, kept until the migration is live. */
async function legacyAllocate(supabase: Service, userId: string, serverId: string) {
  const [{ data: server }, { data: member }] = await Promise.all([
    supabase.from("servers").select("id, suspended_at").eq("id", serverId).maybeSingle(),
    supabase.from("server_members").select("user_id").eq("server_id", serverId).eq("user_id", userId).maybeSingle(),
  ]);
  if (!server) return NextResponse.json({ error: "Space not found." }, { status: 404 });
  if ((server as { suspended_at?: string | null }).suspended_at) {
    return NextResponse.json({ error: "That space is suspended." }, { status: 403 });
  }
  if (!member) return NextResponse.json({ error: "Join that space first." }, { status: 403 });

  const [{ data: sub }, { data: giftRows }] = await Promise.all([
    supabase.from("subscriptions").select("plan,status").eq("user_id", userId).maybeSingle(),
    supabase.from("gift_entitlements").select("plan,expires_at").eq("user_id", userId),
  ]);
  const plan = effectivePlan(
    (sub as { plan: string | null; status: string | null } | null) ?? null,
    (giftRows as Array<{ plan: string | null; expires_at: string | null }> | null) ?? null,
  );
  const grant = plan === "aero" ? MONTHLY_GRANT : plan === "lite" ? LITE_MONTHLY_GRANT : 0;
  if (grant === 0) {
    return NextResponse.json(
      { error: "Monthly Catalysts come with a paid plan — Aero gets 4, Lite gets 1." },
      { status: 403 },
    );
  }
  const { count } = await supabase
    .from("server_catalysts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("source", "grant")
    .gte("created_at", monthStartIso());
  const used = count ?? 0;
  if (used >= grant) return NextResponse.json({ error: "No monthly credits left." }, { status: 403 });
  const { error } = await supabase.from("server_catalysts").insert({ server_id: serverId, user_id: userId, source: "grant" });
  if (error) return NextResponse.json({ error: "Could not add catalyst." }, { status: 500 });
  return NextResponse.json({ ok: true, remaining: grant - used - 1 });
}
