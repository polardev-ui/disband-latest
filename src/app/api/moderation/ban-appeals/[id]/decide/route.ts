import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { getUserFromRequest, requirePlatformManager, requireSupportStaff } from "@/lib/server-auth";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = await getUserFromRequest(request as import("next/server").NextRequest);
    if (!user) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });

    const isStaff = await requireSupportStaff(user.id);
    if (!isStaff) return NextResponse.json({ error: "Insufficient permissions." }, { status: 403 });

    const service = getServiceSupabase();
    if (!service) return NextResponse.json({ error: "Moderation service unavailable." }, { status: 503 });

    let body: { decision?: string; approve?: boolean };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const approve = body.approve === true;
    const newStatus = approve ? "approved" : "denied";

    // Lifting a platform ban is a manager's call, the same as banning in the
    // first place. Staff can still turn an appeal down.
    if (approve && !(await requirePlatformManager(user.id))) {
      return NextResponse.json({ error: "Only a platform manager can approve an appeal." }, { status: 403 });
    }

    // Decided once: only a pending appeal changes, and only the request that
    // flips it goes on to lift the ban.
    const { data: decided, error } = await service
      .from("ban_appeals")
      .update({
        status: newStatus,
        decision: body.decision?.trim() || null,
        reviewer_id: user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .in("status", ["pending", "reviewing"])
      .select("user_id");
    if (!error && !decided?.length) {
      return NextResponse.json({ error: "That appeal has already been decided." }, { status: 409 });
    }

    if (!error && approve) {
      const appealUser = (decided as { user_id: string }[])[0].user_id;
      await service.from("platform_bans").delete().eq("user_id", appealUser);
    }

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true, status: newStatus });
  } catch (err) {
    console.error("ban-appeals decide error", err);
    return NextResponse.json({ error: "Moderation service failed. Try again." }, { status: 500 });
  }
}
